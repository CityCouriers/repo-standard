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
  git -C "$ROOT" rev-parse --verify -q "${base}^{commit}" >/dev/null 2>&1 || die "SHA bazy nie istnieje w repozytorium: brak skanu"
  scope="${base}..${head}"
fi

config_args=()
[ -f "$ROOT/.gitleaks.toml" ] && config_args+=(--config "$ROOT/.gitleaks.toml")
ignore_args=()
[ -f "$ROOT/.gitleaksignore" ] && ignore_args+=(--gitleaks-ignore-path "$ROOT/.gitleaksignore")

# --diff-merges=first-parent pokazuje merge wobec pierwszego rodzica (także rozwiązanie konfliktu); --redact i brak
# szczegółowego trybu: wartości trafień nie trafiają do logu. Flaga ignorowania komentarza allow: autor PR nie może
# wyciszyć trafienia komentarzem w swojej linii (wyjątki wyłącznie z konfiguracji domyślnej gałęzi).
"$GITLEAKS_BIN" git "${config_args[@]}" "${ignore_args[@]}" --ignore-gitleaks-allow --redact --no-banner --exit-code 42 \
  --log-opts="--diff-merges=first-parent $scope" "$ROOT"
scan_rc=$?

# Drugi przebieg po plikach, których pierwszy przebieg może nie widzieć: (1) `git log -p` pomija pliki, które Git uznaje
# za binarne (UTF-16 z BOM z PowerShella 5.1, bajt NUL); (2) domyślna konfiguracja gitleaksa wyłącza całe ścieżki
# (node_modules, svg, go.sum, pliki blokad i inne), a autor PR może nazwać plik zgodnie z takim wyjątkiem. `gitleaks stdin`
# nie zna ścieżki, więc jej wyjątki nie działają: plik binarny idzie w całości po usunięciu bajtów NUL (UTF-16 z tekstem
# ASCII staje się czytelny), plik tekstowy jako zmienione linie (`git show -U0`, jak w pierwszym przebiegu). Pary
# (commit, plik) objęte wyjątkami zaufanej konfiguracji (`commits`, `paths`, odciski w .gitleaksignore) są pomijane,
# żeby udokumentowany wyjątek działał tak samo w obu przebiegach. Błąd odczytu albo narzędzia to kod 2, nigdy „czysto".
work_dir="$(mktemp -d)" || die "brak katalogu tymczasowego"
trap 'rm -rf "$work_dir"' EXIT
excepted_commits=""; excepted_paths=""; excepted_fps=""
if [ -f "$ROOT/.gitleaks.toml" ]; then
  excepted_commits="$(grep -oE "^[[:space:]]*'[0-9a-f]{40}'" "$ROOT/.gitleaks.toml" | tr -d "[:space:]'")"
  excepted_paths="$(grep -oE "^[[:space:]]*'\^[^']+\\$'" "$ROOT/.gitleaks.toml" | sed -e "s/^[[:space:]]*'^//" -e "s/\\$'\$//" -e 's/\\\./\./g')"
fi
if [ -f "$ROOT/.gitleaksignore" ]; then
  # Odciski `pełne-SHA:plik:reguła:numer`: drugi przebieg stosuje je dla konkretnego trafienia (reguła i numer linii), nie dla całego pliku.
  excepted_fps="$(grep -E '^[0-9a-f]{40}:' "$ROOT/.gitleaksignore")"
  case "$?" in 0|1) ;; *) die "odczyt .gitleaksignore nie powiódł się" ;; esac
fi
is_excepted() {
  local commit="$1" path="$2"
  # Nazwa pliku z nową linią mogłaby dopasować się do wpisu wyjątku jako jedna z linii wzorca: nigdy nie jest wyjątkiem.
  case "$path" in *$'\n'*) return 1 ;; esac
  if [ -n "$excepted_commits" ] && printf '%s\n' "$excepted_commits" | grep -Fxq -- "$commit"; then return 0; fi
  if [ -n "$excepted_paths" ] && printf '%s\n' "$excepted_paths" | grep -Fxq -- "$path"; then return 0; fi
  return 1
}
# Odciski z .gitleaksignore dla pary (commit, plik) w postaci, jaką zna `gitleaks stdin` (`:reguła:numer`, bo stdin nie ma
# ścieżki ani commitu). Numery linii zgadzają się z plikiem, bo skanowana treść zachowuje numerację (patrz content_pass).
# Wyciszone jest tylko to jedno trafienie; reszta pliku jest skanowana. Nazwa z nową linią nie dopasowuje niczego.
make_ignore() {
  : > "$work_dir/ign"
  [ -n "$excepted_fps" ] || return 0
  case "$2" in *$'\n'*) return 0 ;; esac
  P="$1:$2:" LC_ALL=C awk '{ sub(/\r$/, "") } index($0, ENVIRON["P"]) == 1 { r = substr($0, length(ENVIRON["P"]) + 1); if (r ~ /^[A-Za-z0-9_.-]+:[0-9]+$/) print ":" r }' \
    <<< "$excepted_fps" > "$work_dir/ign" || die "odciski wyjątków nie zostały odczytane"
}
# Pliki z listy `git diff --raw -z` (rozdzielanej bajtem NUL, więc nazwy z tabulacją, nową linią, cudzysłowem i ukośnikiem
# nie są cytowane), dla każdego commitu zakresu względem pierwszego rodzica (korzeń: puste drzewo). Rodzaje zmian A, M i T
# (zmiana typu: zwykły plik na dowiązanie i odwrotnie). Treść bierzemy po identyfikatorach obiektów, nie po ścieżce:
# nazwa pliku nie może zmienić znaczenia (wzorzec pathspec `:(top)x.svg`), a atrybuty z PR (np. `-diff`) nie ukryją zmiany.
# Skanowana jest cała treść obiektu (po usunięciu NUL); w pliku tekstowym zmienionym liczą się trafienia obejmujące dodaną linię.
# Moduły podrzędne (tryb 160000) nie mają treści do skanu. Każde niepowodzenie gita to kod 2.
content_pass() {
  local commit parent path meta rc found=0 empty_tree commits old_mode new_mode old_sha new_sha status has_nul ignore_second filter_added report_args verdict
  git -C "$ROOT" rev-parse --verify -q HEAD >/dev/null 2>&1 || return 0
  empty_tree="$(git -C "$ROOT" hash-object -t tree --stdin </dev/null)" || die "puste drzewo: błąd gita"
  commits="$(git -C "$ROOT" rev-list $scope)" || die "lista commitów zakresu nie powiodła się"
  for commit in $commits; do
    if git -C "$ROOT" rev-parse --verify -q "${commit}^1" >/dev/null 2>&1; then parent="${commit}^1"; else parent="$empty_tree"; fi
    git -C "$ROOT" diff --raw -z --no-renames --diff-filter=AMT "$parent" "$commit" > "$work_dir/list" \
      || die "lista plików commitu ${commit:0:7} nie powiodła się"
    while IFS= read -r -d '' meta && IFS= read -r -d '' path; do
      read -r old_mode new_mode old_sha new_sha status <<< "${meta#:}"
      [ "$new_mode" = "160000" ] && continue
      if is_excepted "$commit" "$path"; then continue; fi
      git -C "$ROOT" cat-file blob "$new_sha" > "$work_dir/new" || die "odczyt obiektu z commitu ${commit:0:7} nie powiódł się"
      # Obecność bajtu NUL sprawdza porównanie plików, nie podstawienie polecenia (Bash gubi NUL w `$(...)`): kod 0 to brak NUL.
      tr -d '\0' < "$work_dir/new" > "$work_dir/nonul" || die "usunięcie NUL z obiektu commitu ${commit:0:7} nie powiodło się"
      cmp -s "$work_dir/new" "$work_dir/nonul"
      case "$?" in 0) has_nul=0 ;; 1) has_nul=1 ;; *) die "porównanie obiektu commitu ${commit:0:7} nie powiodło się" ;; esac
      # Skanowana jest zawsze CAŁA treść obiektu (bez NUL), żeby reguły wielolinijkowe (klucz prywatny: BEGIN i END) widziały
      # komplet linii także wtedy, gdy zmieniła się tylko część. Dla pliku zmienionego (nie nowego i bez NUL) liczy się tylko
      # trafienie, którego zakres linii obejmuje dodaną linię (lista `added` z różnicy obiektów): stary sekret w niezmienionych
      # liniach nie daje trafienia.
      cp "$work_dir/nonul" "$work_dir/scan" || die "kopia obiektu commitu ${commit:0:7} nie powiodła się"
      filter_added=0
      if [ "$status" != "A" ] && [ "$has_nul" -eq 0 ]; then
        filter_added=1
        git -C "$ROOT" diff --text -U0 "$old_sha" "$new_sha" > "$work_dir/diff" || die "różnica obiektów z commitu ${commit:0:7} nie powiodła się"
        LC_ALL=C awk '/^@@ / { split($3, a, ","); line = substr(a[1], 2) + 0; inhunk = 1; next } inhunk && /^\+/ { print line; line++ }' \
          "$work_dir/diff" > "$work_dir/added" || die "lista dodanych linii commitu ${commit:0:7} nie powiodła się"
      fi
      make_ignore "$commit" "$path"
      ignore_second=()
      [ -s "$work_dir/ign" ] && ignore_second=(--gitleaks-ignore-path "$work_dir/ign")
      report_args=()
      if [ "$filter_added" -eq 1 ]; then rm -f "$work_dir/rep.json"; report_args=(--report-format json --report-path "$work_dir/rep.json"); fi
      "$GITLEAKS_BIN" stdin "${config_args[@]}" "${ignore_second[@]}" "${report_args[@]}" --ignore-gitleaks-allow --redact --no-banner --exit-code 42 < "$work_dir/scan" >/dev/null 2>&1
      rc=$?
      case "$rc" in
        0) ;;
        42)
          if [ "$filter_added" -eq 0 ]; then
            found=1
          else
            # Raport bez żadnego trafienia przy kodzie 42 to błąd (wynik NONE), nigdy „czysto".
            verdict="$(LC_ALL=C awk 'FILENAME == ARGV[1] { ad[$1] = 1; next }
              /"StartLine":/ { s = $2 + 0 } /"EndLine":/ { e = $2 + 0; n++; for (i = s; i <= e; i++) if (i in ad) hit = 1 }
              END { print (hit ? "HIT" : (n > 0 ? "CLEAN" : "NONE")) }' "$work_dir/added" "$work_dir/rep.json")" || die "odczyt raportu gitleaksa nie powiódł się"
            case "$verdict" in HIT) found=1 ;; CLEAN) ;; *) die "raport gitleaksa (drugi przebieg) bez trafień mimo kodu 42" ;; esac
          fi ;;
        *) die "gitleaks (drugi przebieg) zakończył się kodem $rc" ;;
      esac
    done < "$work_dir/list"
  done
  return $found
}
if [ "$scan_rc" -eq 0 ]; then
  content_pass || scan_rc=42
fi

control_dir="$work_dir/control"; mkdir "$control_dir" || die "brak katalogu tymczasowego"
# Kontrola ujemna z `gitleaks:allow` w linii: przechodzi tylko wtedy, gdy --ignore-gitleaks-allow naprawdę działa.
printf 'token = "github_pat_%s" # gitleaks:allow\n' "$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 82)" > "$control_dir/fake.env"
"$GITLEAKS_BIN" dir "${config_args[@]}" "$control_dir" --ignore-gitleaks-allow --redact --no-banner --exit-code 42 >/dev/null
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
