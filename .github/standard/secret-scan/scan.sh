#!/usr/bin/env bash
# Skan sekretów (gitleaks) dla wzorca repo-standard. Uruchamiany z domyślnej gałęzi (zaufany kod i konfiguracja);
# historia PR jest wyłącznie DANYMI: trafia do repozytorium przez `git fetch` refu PR i jest skanowana jako zakres.
#
#   scan.sh --all                                     skan całej historii
#   scan.sh --pr NUMER --base SHA --head SHA          skan zakresu SHA-bazy..SHA-HEAD po pobraniu refs/pull/NUMER/head
#   scan.sh --install                                 tylko instalacja gitleaksa (np. do testów)
#
# Kody wyjścia: 0 czysto, 1 wykryto sekret, 2 błąd działania (nigdy „czysto"). Kolejność: walidacja konfiguracji,
# skan, kontrola ujemna (ta sama konfiguracja, `--exit-code 42`: gitleaks zwraca 1 zarówno przy wykryciu, jak i
# przy błędzie, więc liczy się tylko dokładnie 42). Zmienne: GITLEAKS_BIN (domyślnie $RUNNER_TEMP/gitleaks),
# SCAN_ROOT (domyślnie katalog bieżący), GH_TOKEN (uwierzytelnienie `git fetch` refu PR, tylko w środowisku).
set -u

GITLEAKS_VERSION="8.30.1"
# Suma SHA-256 archiwum zgodna z gitleaks_8.30.1_checksums.txt wydania.
GITLEAKS_SHA256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"

die() { echo "BŁĄD: $*" >&2; exit 2; }

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${SCAN_ROOT:-.}"
GITLEAKS_BIN="${GITLEAKS_BIN:-${RUNNER_TEMP:-/tmp}/gitleaks}"
unset GITLEAKS_CONFIG GITLEAKS_CONFIG_TOML

install_gitleaks() {
  [ -x "$GITLEAKS_BIN" ] && return 0
  local dir archive
  dir="$(dirname "$GITLEAKS_BIN")"
  archive="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
  curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$dir/$archive" \
    "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/$archive" || die "pobranie gitleaksa nie powiodło się"
  echo "$GITLEAKS_SHA256  $dir/$archive" | sha256sum -c - >/dev/null || die "suma SHA-256 gitleaksa niezgodna"
  tar -xzf "$dir/$archive" -C "$dir" gitleaks || die "rozpakowanie gitleaksa nie powiodło się"
  [ -x "$GITLEAKS_BIN" ] || die "brak gitleaksa po instalacji"
}

mode=""; pr=""; base=""; head=""
case "${1:-}" in
  --all) mode=all; [ $# -eq 1 ] || die "użycie: scan.sh --all | --pr NUMER --base SHA --head SHA | --install" ;;
  --install) mode=install; [ $# -eq 1 ] || die "użycie: scan.sh --all | --pr NUMER --base SHA --head SHA | --install" ;;
  --pr)
    mode=pr
    [ $# -eq 6 ] && [ "$3" = --base ] && [ "$5" = --head ] || die "użycie: scan.sh --all | --pr NUMER --base SHA --head SHA | --install"
    pr="$2"; base="$4"; head="$6"
    [[ "$pr" =~ ^[1-9][0-9]*$ ]] || die "numer PR: oczekiwano liczby całkowitej"
    [[ "$base" =~ ^[0-9a-f]{40}$ ]] || die "SHA bazy: oczekiwano pełnego SHA"
    [[ "$head" =~ ^[0-9a-f]{40}$ ]] || die "SHA HEAD: oczekiwano pełnego SHA"
    ;;
  *) die "użycie: scan.sh --all | --pr NUMER --base SHA --head SHA | --install" ;;
esac

install_gitleaks
[ "$mode" = install ] && exit 0

# gitleaks zwraca 0 także wtedy, gdy git zawiódł (np. katalog bez repozytorium): to nie może być „czysto".
git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1 || die "SCAN_ROOT nie jest repozytorium Git: brak skanu"

node "$HERE/validate-config.js" "$ROOT" || die "konfiguracja skanu niedozwolona, skan się nie zaczyna"

scope="--all"
if [ "$mode" = pr ]; then
  # Historia PR jako dane: pobranie refu, bez wykonywania czegokolwiek z pobranych commitów.
  if [ -n "${GH_TOKEN:-}" ]; then
    export GIT_CONFIG_COUNT=1
    export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
    GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"
    export GIT_CONFIG_VALUE_0
  fi
  git -C "$ROOT" fetch --no-tags --quiet origin "+refs/pull/${pr}/head" || die "pobranie refs/pull/${pr}/head nie powiodło się"
  fetched="$(git -C "$ROOT" rev-parse FETCH_HEAD)" || die "brak FETCH_HEAD"
  [ "$fetched" = "$head" ] || die "HEAD PR zmienił się po odczycie (${fetched:0:7} zamiast ${head:0:7}): brak skanu"
  scope="${base}..${head}"
fi

config_args=()
[ -f "$ROOT/.gitleaks.toml" ] && config_args+=(--config "$ROOT/.gitleaks.toml")
ignore_args=()
[ -f "$ROOT/.gitleaksignore" ] && ignore_args+=(--gitleaks-ignore-path "$ROOT/.gitleaksignore")

# --diff-merges=first-parent pokazuje merge wobec pierwszego rodzica (także rozwiązanie konfliktu); --redact i brak
# --verbose: wartości trafień nie trafiają do logu.
"$GITLEAKS_BIN" git "${config_args[@]}" "${ignore_args[@]}" --redact --no-banner --exit-code 42 \
  --log-opts="--diff-merges=first-parent $scope" "$ROOT"
scan_rc=$?

control_dir="$(mktemp -d)" || die "brak katalogu tymczasowego"
trap 'rm -rf "$control_dir"' EXIT
printf 'token = "github_pat_%s"\n' "$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 82)" > "$control_dir/fake.env"
"$GITLEAKS_BIN" dir "${config_args[@]}" "$control_dir" --redact --no-banner --exit-code 42 >/dev/null
control_rc=$?

if [ "$control_rc" -ne 42 ]; then
  echo "BŁĄD: kontrola ujemna nie wykryła sztucznego tokenu (kod $control_rc zamiast 42): skaner albo konfiguracja nie działa." >&2
  exit 2
fi
case "$scan_rc" in
  0) echo "OK: brak sekretów w zakresie $scope"; exit 0 ;;
  42) echo "WYKRYTO sekret w zakresie $scope" >&2; exit 1 ;;
  *) echo "BŁĄD: gitleaks zakończył się kodem $scan_rc" >&2; exit 2 ;;
esac
