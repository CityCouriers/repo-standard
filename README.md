# repo-standard

> **Status: wersja wstępna, przed wydaniem `v1.0.0`.** Działa synchronizator `standard_sync.js` (`check`, `check --self`, `apply`), walidator pliku parametrów, manifest i CI tego repozytorium (testy, skan prywatności, skan sekretów). Działa też bramka audytu zgłoszeń z triage (workflow `issue-audit.yml`, opis w sekcji „Bramka audytu zgłoszeń”), w tym repozytorium: zgłoszenia tego repozytorium są audytowane tą bramką. Działa też kontrola rozjazdu (workflow `standard-drift.yml`, sekcja „Kontrola rozjazdu”); jej pilot na prawdziwym zestawie reguł gałęzi jeszcze się nie odbył, więc u konsumentów jest informacyjna. Skan sekretów ma gotowy workflow `secret-scan.yml` z jawnym statusem `secret-scan-head` (sekcja „Skan sekretów”); jego pilot też jeszcze się nie odbył, więc status nie jest wymaganą kontrolą. Pozostałe elementy z tabeli poniżej (`review-gate` i inne) powstają w kolejnych zgłoszeniach. Do wydania `v1.0.0` niczego stąd nie wolno kopiować do produkcyjnych repozytoriów.

Docelowo: wspólne przepływy GitHub Actions, skrypty bramek i szablony dla repozytoriów CityCouriers. Każdy element ma mieć jedną wersję wzorcową, a repozytorium, które go używa, kopiuje ją bez zmian i trzyma jeden mały plik parametrów. Rozjazd kopii od wzorca ma wykrywać automat.

## Zasada nadrzędna repozytorium

To repozytorium jest centralnym punktem standardu w obu kierunkach: wszystko, co ma być wspólne, trafia tu i stąd jest pobierane, a poprawka znaleziona w konsumencie wraca tu jako PR, nie zostaje lokalną kopią. Wersję wzorcową elementu wybiera się według zachowania, nie według tego, w którym repozytorium powstała.

Opis każdego PR, który wnosi element do wzorca, zawiera tabelę: **wybrane źródło** (repozytorium i publiczny pełny SHA commita, z którego wzięto kod), **powód wyboru** oraz **dodatki z innych wersji** (co przeniesiono z innych kopii, żeby wzorzec nie zgubił ich zachowania). Zmiany względem źródła wymienia się plik po pliku, z powodem.

Repozytorium wzorca nie konsumuje własnego wydania. W `.github/repo-standard.json` zostaje na stałe znacznik braku wydania: `standard.version` = `v0.0.0` i `standard.sha` złożony z samych zer (40 znaków). Jest to wartość poprawna dla schematu, ale nie wskazuje żadnego commita. Zgodność wzorca z jego własnym manifestem pilnuje `check --self`, a nie `check`.

## Zasada działania (docelowa)

1. Wzorzec jest wydawany z tagiem (`v1.0.0`, `v1.1.0`, ...). Wydanie zawiera `manifest.json`: ścieżkę, rodzaj i sumę SHA-256 każdego pliku.
2. Repozytorium-konsument kopiuje pliki wydania skryptem `standard_sync.js apply`. Skrypt pobiera manifest i pliki z tego publicznego repozytorium po pełnym SHA commita wydania, bez tokenu, i zapisuje wersję oraz SHA w pliku parametrów konsumenta.
3. Workflow `standard-drift.yml` (też kopiowany) biegnie w soboty, przy każdym PR do domyślnej gałęzi (bez filtra ścieżek), po `push` na domyślną gałąź i ręcznie. Porównuje pliki z manifestem wersji z pliku parametrów i sprawdza odstępstwa (sekcja „Odstępstwa”). Przy PR i przy uruchomieniu ręcznym jest czerwony przy rozjeździe; w sobotę zakłada albo aktualizuje jedno zgłoszenie „Rozjazd wzorca” z etykietami poza zakresem bramki audytu (`P3`, `T1`, `area:process`).
4. Aktualizacja to zwykły PR w repozytorium-konsumencie, z jego własnym audytem i CI. Kontrola nie zapisuje do plików repozytorium: token `GITHUB_TOKEN` nie ma uprawnienia do zmiany plików w `.github/workflows` ([lista uprawnień](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions)), więc automatyczna synchronizacja wymagałaby dodatkowego sekretu, którego świadomie nie wprowadzamy.

`repo-standard` jest wzorcem kopiowanym do repozytoriów, nie wspólnym workflow ani bramką organizacji. Przepływy wielokrotnego użytku (`workflow_call`) i reguła organizacji „Require workflows” nie są planowane (decyzja właściciela z 2026-11-11).

## Elementy wzorca (zakres `v1.0.0`)

Wersja wzorcowa każdego elementu została wybrana według zachowania, nie według języka. Skrypty są w Node.js (CommonJS, wyłącznie biblioteka standardowa, bez zależności i bez `npm install`), wersja środowiska (Node 22) jest zapisana w workflow.

| element | co robi | parametr lokalny |
| --- | --- | --- |
| bramka audytu zgłoszeń `audit:*` | stan audytu zgłoszeń w zakresie (priorytet P0-P2 albo ryzyko T2/T3): wyłącznie strona przeciwna autorowi wydaje ważny werdykt `/audit-ok` albo `/audit-changes`; autor jest ustalany z trzech zgodnych sygnałów (podpis, etykieta `by:agent`, aplikacja, przez którą powstała treść); edycja treści albo komendy unieważnia werdykt | `audit.active_since` |
| triage | uzupełnia brakujące P, T i area z tabeli „Triage” w treści zgłoszenia, nakłada i zdejmuje `needs-triage`; wymagane rodziny są stałe: P, T, area | `triage.active_since` |
| szablon PR i składnia powiązania | szablon `.github/PULL_REQUEST_TEMPLATE.md` (rodzaj `seed`) i wzorcowy parser pierwszej linii opisu: dokładnie `Fixes #n` (ostatni PR zgłoszenia, zamyka je przy scaleniu) albo `Refs #n` (PR częściowy), jedna składnia we wszystkich repozytoriach; szczegóły w sekcji „Szablon PR i powiązanie PR ze zgłoszeniem” | brak |
| kontrola powiązania PR ze zgłoszeniem (osobny element) | zgłoszenie musi istnieć, nie być PR i być otwarte; słowa zamykające w tytule PR są błędem; PR Dependabota jest wyjątkiem; używa wzorcowego parsera | brak |
| strażnik wersji roboczej | job zbiorczy: PR w Draft jest zawsze czerwony; poza Draft wymagane joby muszą mieć `success`, pozostałe `skipped`; brak wyniku albo wynik nieznany jest czerwony | `quality_gate.jobs`, `quality_gate.required` |
| bramka przeglądu `review-gate` | zielona, gdy ostatni ważny werdykt strony przeciwnej wskazuje pełny SHA HEAD, powiązane zgłoszenia mają `audit:ok`, a zmiana plików bramek ma linię „Zmiana bramki: zaakceptowana”; kod z domyślnej gałęzi | `review_gate.protected_paths` |
| etykiety | rdzeń etykiet (`labels-core.json`: P, T, `blocked`, `needs-triage`, `by:agent`, `audit:*`) kopiowany bez zmian, plus lokalny `.github/labels.json` poza manifestem; synchronizacja zapisuje tylko z domyślnej gałęzi, w dwóch fazach, i weryfikuje stan po zmianie; rdzeń jest nieusuwalny; etykieta spoza obu plików łamie zgodność, ale nie jest ruszana | lokalny `.github/labels.json` |
| skan sekretów `secret-scan` | gitleaks z przypiętą wersją i sumą SHA-256: zakres PR, push, ręczny `--all` i bieg tygodniowy `--all` | opcjonalny `.gitleaks.toml` |
| kontrola workflow `workflow-lint` | actionlint z przypiętą wersją i sumą; osobny workflow z filtrem ścieżek, niewymagany | brak |
| polityka workflow | wszystkie `uses:` spoza repozytorium na pełnym SHA z komentarzem wersji, `permissions: {}` na poziomie workflow, literalny runner GitHub-hosted dla wyzwalaczy PR | brak |
| Dependabot | blok `github-actions`: `weekly`, sobota, grupowanie, etykieta `dependencies` | inne ekosystemy dopisuje konsument |
| release-drafter | autolabeler pomija Draft i forki | lokalny `release-drafter.yml` (kategorie) |
| kontrola rozjazdu | `standard_sync.js`, `standard-drift.yml` | `standard`, `overrides` |

Elementy zależne od repozytorium (treść szablonów, sekcje dowodów w PR, łańcuch narzędzi jakości, budowa wydań, workflow lokalne) zostają w konsumencie. Standard dostarcza tylko szkielet i test spójności: `config.yml` szablonów zgłoszeń, stopkę podpisu, pierwszą linię `Fixes`/`Refs` w szablonie PR oraz test zgodności jobu `quality-gate` z parametrami.

## Szablony zgłoszeń

Wzorzec leży w `.github/ISSUE_TEMPLATE/` tego repozytorium (używamy go też sami); konsument dostaje te same ścieżki (rodzaj `seed`: kopiowane raz, potem sprawdzany tylko kontrakt, treść zostaje lokalna).

| plik | rodzaj zgłoszenia |
| --- | --- |
| `zadanie.md` | zmiana, poprawka, dług techniczny, znalezisko z audytu (lokalizacje w „Kontekst i ustalenia”) |
| `blad.md` | błąd: objaw i wpływ, odtworzenie, oczekiwane i rzeczywiste, środowisko i dowody |
| `epik.md` | zgłoszenie zbiorcze: lista elementów, każdy w osobnym zgłoszeniu |
| `config.yml` | `blank_issues_enabled: false`; `contact_links` dopisuje repozytorium lokalnie |

Wybrano trzy rodzaje, bo tylko one różnią się czytanym przez ludzi układem; dług techniczny i funkcję pokrywa `zadanie`. Typ zgłoszenia niesie nazwa szablonu, nie osobna etykieta. Szablon audytu dokumentu, szablon operacyjny i pola projektowe (np. etap) zostają lokalne w repozytoriach, które ich potrzebują.

Kontrakt (sprawdza `.github/standard/templates/template_contract.js`, markery w manifeście):

- frontmatter z `name`, `about` i `labels: needs-triage`; wartość zawierająca „: ” musi być w cudzysłowie (inaczej nagłówek nie jest poprawnym YAML i GitHub go nie odczyta); w treści pola `**Refs:**`, `**Rola autora:**`, `**Rola recenzenta`;
- sekcja `## Triage` z tabelą o nagłówkach `pole | wartość` i wierszami `priorytet`, `ryzyko`, `obszar`; placeholdery `P0-P4`, `T1-T3`, `area:*` to zwykły tekst i nie nadają etykiet, wypełnione wartości muszą być nazwami istniejących etykiet;
- ostatnia linia to instrukcja podpisu (`Podpis: ...`), czyli NIE ważny podpis: niewypełniony szablon nie jest uznany za podpisany;
- bez bajtów CR i bez półpauz i pauz poza nazwami podpisów (tylko łącznik „-”);
- `config.yml` z `blank_issues_enabled: false`.

```bash
node .github/standard/templates/template_contract.js check [--root .]
node --test "tests/*.test.js"
```

`check` zwraca 0 (zgodne), 1 (naruszenia kontraktu) albo 2 (błąd działania: brak katalogu szablonów, nieczytelny plik). Test na renderze (`tests/template-render.test.js`) przepuszcza wyrenderowany szablon (fixture z `POST /markdown`, tryb `gfm`) przez TEN SAM czytnik tabeli „Triage” i listę stron podpisu, których używa bramka audytu z `.github/standard/audit/`, bez kopii i bez atrapy. Test nazw etykiet czyta rdzeń `.github/standard/labels/labels-core.json` i lokalny `.github/labels.json`; brak któregokolwiek z tych plików to błąd. Odświeżenie fixture po zmianie szablonu: wyrenderuj szablon niewypełniony i wypełniony poleceniem `gh api -X POST markdown -f mode=gfm -F text=@plik` (`-F` czyta treść pliku, `-f` przekazałoby dosłowny napis) i zapisz wyniki w `tests/fixtures/issue-templates-rendered.json` razem z sumą SHA-256 źródła; test dryfu jest czerwony, gdy suma nie zgadza się z szablonem.

Parametr repozytorium: lista używanych rodzajów szablonów NIE jest jeszcze częścią schematu pliku parametrów; do rozstrzygnięcia w osobnym zgłoszeniu o schemacie i w zgłoszeniu o dystrybucji. Do tego czasu `apply` kopiuje wszystkie rodzaje i każdy szablon wpisany do manifestu jest wymagany: `check` zgłasza brak pliku także dla rodzaju `seed`, a `apply` odtwarza usunięty szablon. Nie usuwaj szablonów z repozytorium konsumenta.

Tekst do stałego promptu agentów (szablon nie wczytuje się przy zakładaniu zgłoszenia z CLI i konektora): każda sekcja wnosi fakt, decyzję, wymaganie albo dowód; bez rytualnego `N/A`; jedna wartość na wiersz „Triage”; podpis strony jako ostatnia linia treści; sekret wklejony do zgłoszenia uznaj za ujawniony.

Mapowanie nazw sekcji na szkic standardu treści zgłoszeń w organizacji (wersja wstępna, nie norma): Cel = cel; „Kontekst i ustalenia” = fakty i źródła; Zakres i „Poza zakresem” = zakres i wyłączenia; „Co zamyka” = kryteria akceptacji (identyfikatory `AC-1`); „Ryzyko i wycofanie” = ryzyka.

## Szablon PR i powiązanie PR ze zgłoszeniem

Trzy odrębne umowy, które nie są zlewane w jedną:

1. **Sekcje szablonu** (markery w `manifest.json`).
2. **Składnia powiązania PR ze zgłoszeniem** (jedna dla wszystkich repozytoriów; parser, wspólne przypadki testowe).
3. **Podpis strony i powiązanie werdyktu z HEAD** (element „bramka przeglądu `review-gate`”): szablon dostarcza tylko miejsce na podpis; nie ustala, kto jest autorem i czy werdykt dotyczy bieżącego HEAD.

### Szablon `.github/PULL_REQUEST_TEMPLATE.md`

Rodzaj `seed`: kopiowany raz, potem `check` sprawdza wyłącznie markery. Markery (zapisane w `manifest.json`, każdy musi występować w pliku): `Fixes #<nr>` (pierwsza linia), `## Dowody`, `## Mutacje`, `## Ryzyko i wycofanie`, `Podpis:` (linia podpisu strony). Pozostałe sekcje są zalecane i nie są markerami; konsument może je zmienić albo usunąć: `## Co zmienia i po co`, `## Realizacja Kryteriów Akceptacji (AC)`, `## Czego nie sprawdzono`, `## Pochodzenie i zmiany względem źródła`, `## Przed Ready for review`.

- Wzorzec: pierwsza linia i nagłówki kontraktowe z markerów; konwencje: pole niedotyczące to `N/A (powód)`, komentarze HTML to instrukcja, placeholdery stoją w nawiasach `<...>`.
- Parametr (lokalnie w konsumencie, markerów nie zmienia): pozycje dowodów zależne od stosu, wiersz mutacji (narzędzie i format), nazwy lokalnych kontroli w „Przed Ready”, sekcje stosowe (przeglądarka, runtime, macierz testów), konwencja tytułu, gdy konsument ma kontrolę tytułu.
- Sekcję lokalną dopisuje się pod markerami (albo w ich treści); nie zmienia się i nie usuwa linii z markerem. Zmiana nazwy markera to zmiana kontraktu: wpis w `manifest.json`, test w tym repozytorium i kontrola konsumenta w jednym wydaniu.
- `Mutacje`: nagłówek jest kontraktem z kontrolą mutacji (kończy się na następnym nagłówku `#`/`##`); format wiersza (narzędzie, pola) jest lokalny. Dokumenty i konfiguracja: test zachowania na kopii zamiast narzędzia mutacyjnego.
- Domyślna pierwsza linia to `Fixes #<nr>`: placeholder nie jest poprawnym numerem, więc niewypełniony szablon jest czerwony dla parsera.

### Składnia powiązania (jedna we wszystkich repozytoriach)

Decyzja właściciela z 2026-11-15: jedna składnia powiązania; `Fixes` zamyka zgłoszenie przy scaleniu, `Refs` dla PR-a częściowego. Parser: `.github/standard/pr-link/pr_link_syntax.js`, funkcja `parse(body)`; wspólne przypadki testowe: `.github/standard/pr-link/cases.json`.

- **Miejsce:** pierwsza linia opisu PR. Znak BOM na początku jest ignorowany; końce linii LF i CRLF są równoważne. Pusta pierwsza linia, komentarz, odstęp albo cokolwiek przed słowem to błąd.
- **Forma:** dokładnie `Fixes #<n>` albo `Refs #<n>`, gdzie `<n>` to liczba dodatnia bez zer wiodących, najwyżej 9 cyfr, zgłoszenie z tego repozytorium. Cała linia, bez dopisków, pogrubień, kropki i przecinka; dopuszczalne są wyłącznie spacje lub tabulatory na końcu linii.
- **Wielkość liter:** dokładnie `Fixes` i `Refs`; inne warianty (`fixes`, `FIXES`, `Fix`, `Closes`, `Resolves`, `Ref`) są błędem.
- **Dwukropek:** błąd (`Fixes: #n`, `Refs: #n`). Dwukropek nie ma znaczenia dla GitHuba, dlatego nie jest dopuszczony: parsery nie mają dwóch dialektów.
- **Jedno zgłoszenie na PR:** `Fixes #a, #b`, `Fixes #a #b` i druga linia powiązania (`Fixes` albo `Refs` jako początek dalszej linii) to błędy.
- **Słowa zamykające poza pierwszą linią:** błąd wszędzie indziej w treści: każde słowo zamykające GitHuba (`close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, `resolved`, wielkość liter bez znaczenia, z dwukropkiem lub bez) z odwołaniem do zgłoszenia (`#n`, `GH-n`, `właściciel/repo#n` albo adres zgłoszenia). Komentarze HTML niczego nie ukrywają i nie są wycinane przed oceną: parser skanuje całą treść, także komentarze (w tym zamknięte `--!>`), więc słowo zamykające z odwołaniem w komentarzu jest błędem tak samo jak poza nim. Uzasadnienie: traktowanie komentarzy przez GitHub nie jest tu zweryfikowane, a zły kierunek błędu zamykałby zgłoszenie. Konsekwencje: `Fixes #n` ukryte w komentarzu nie jest ignorowane (jest błędem), a pierwsza linia będąca komentarzem jest błędem (patrz Miejsce). Linia zaczynająca się od `Refs` jest drugim powiązaniem, ale `Refs` w środku linii (np. wewnątrz komentarza) nie jest powiązaniem i niczego nie zamyka.
- **`Fixes` albo `Refs` jest wymagane:** brak obu (także placeholder `<nr>`) to błąd.
- **Wynik:** `parse(body)` zwraca `{ kind, issue, errors }`. `kind` (`Fixes` albo `Refs`) i `issue` są ustawione, gdy pierwsza linia jest poprawna, a `errors` jest wtedy puste albo opisuje naruszenia w dalszej części. Kontrola PR traktuje niepuste `errors` jako czerwone, niezależnie od `kind`.
- **Tytuł PR:** słowa zamykające z odwołaniem w tytule to błąd, ale parser opisu ich nie sprawdza (nie dostaje tytułu). Sprawdza je kontrola PR funkcją `titleErrors(title)` z tego samego modułu, wywołaną obok `parse(body)`.
- **Poza parserem:** stan zgłoszenia (istnieje, nie jest PR, jest otwarte) sprawdza kontrola PR przez API; komunikaty commitów i komunikat squasha nie są objęte tą umową, więc szablon i parser nie obiecują, że żaden scalony PR nie zamknie zgłoszenia inaczej niż przez pierwszą linię.

Dotychczasowe kontrole w repozytoriach organizacji różniły się: pierwsza linia albo dowolne miejsce w opisie, dwukropek wymagany, zabroniony albo opcjonalny, `Fixes` dozwolone albo zabronione, dodatkowe słowa (`Closes`, `Resolves`, `Ref`). Ta umowa je ujednolica; każda kontrola konsumenta jest zmieniana razem z kolejnym wydaniem wzorca, z własnym PR, audytem i mutacjami zmienionych plików. Do czasu wydania nic w konsumentach od tej umowy nie zależy.

Wspólne przypadki (`cases.json`) przechodzi parser w tym repozytorium; kontrola PR w konsumencie ma przejść te same przypadki (część „body”: wynik `parse`, część „title”: wynik `titleErrors`).

### Kolejność wdrożeń

Szablon i parser wchodzą w wydaniu przed kontrolą PR w konsumencie; kontrole wszystkich konsumentów zmieniane są w jednej fali wydania. Kto wchodzi drugi (kontrola PR albo bramka przeglądu), dopisuje test krzyżowy zgodności z markerami i z przypadkami.

### Testy tego elementu

```bash
node --test "tests/pr-template.test.js" "tests/pr-link-syntax.test.js"
```

`tests/pr-template.test.js` pilnuje zgodności szablonu z manifestem (każdy marker w pliku, każdy nagłówek kontraktowy ma marker), formy niewypełnionego szablonu (czerwony dla parsera, bez słowa zamykającego z numerem, bez placeholderów w formie `#nr`, zbalansowane komentarze), a także kontroli zerowej i ujemnej: szablon bez zmian jest zgodny z `check --self`, a kopia bez któregokolwiek markera jest odrzucona. Zwykły test (bez `todo`) sprawdza na rzeczywistym module `issue-audit-sides.js`, że oba podpisy z szablonu są rozpoznawane jako strona agenta lokalnego i ChatGPT, a niewypełniony szablon nie ustala żadnej strony.

## Plik parametrów `.github/repo-standard.json`

Jedyny plik konsumenta, którego standard nigdy nie nadpisuje.

```json
{
  "schema": 1,
  "standard": { "version": "v1.0.0", "sha": "<pełny SHA 40 znaków>" },
  "audit": { "active_since": "RRRR-MM-DDTGG:MM:SSZ" },
  "triage": { "active_since": "RRRR-MM-DDTGG:MM:SSZ" },
  "quality_gate": { "workflow": "quality.yml", "jobs": ["..."], "required": { "pull_request": ["..."], "push": ["..."], "workflow_dispatch": ["..."] } },
  "review_gate": { "protected_paths": ["config/protected.json"] },
  "drift": { "strict": false },
  "overrides": [ { "path": ".github/workflows/x.yml", "reason": "...", "until": "RRRR-MM-DD", "issue": "owner/repo#nr" } ]
}
```

`drift.strict` mówi, czy konsument ma w rulesecie domyślnej gałęzi włączone „wymagaj aktualnej gałęzi” (`strict`). Wartość domyślna to `false` (ustawienie jest decyzją konsumenta, wzorzec go nie wymusza i nie zmienia ustawień repozytoriów). Plik parametrów jej nie egzekwuje; odczytuje ją kontrola rozjazdu, żeby wiedzieć, czy po zmianie domyślnej gałęzi musi sama przeliczyć statusy otwartych PR.

Daty aktywacji leżą w pliku, w historii repozytorium, a nie w zmiennej repozytorium: zmienna zmienia się bez śladu w gicie, a data przesuwa granicę, od której obowiązuje audyt.

## Manifest

| rodzaj | znaczenie |
| --- | --- |
| `exact` | suma SHA-256 pliku musi zgadzać się z manifestem |
| `block` | porównanie bloku tekstu (np. wpisu `github-actions` w `dependabot.yml`), reszta pliku jest lokalna |
| `seed` | plik kopiowany raz; potem sprawdzany tylko kontrakt (wymagane znaczniki) |
| `param` | plik lokalny, walidowany schematem |

Pliki z flagą `critical` (skrypty i workflow bramek, kontroli rozjazdu, polityki, schemat parametrów) są zawsze `exact` i nie mogą mieć odstępstwa. Odstępstwo w `overrides` dotyczy wyłącznie plików z `overridable: true` i wymaga otwartego zgłoszenia z `audit:ok` w tym samym repozytorium, terminu najwyżej 90 dni i powodu (szczegóły w sekcji „Odstępstwa”). Zmiana `overrides` jest zmianą plików bramek.

`manifest.json` nie ma własnego wpisu z sumą (samo-hashowanie jest niewykonalne): jego integralność wynika z przypiętego commita wydania, a `check --self` pilnuje jego schematu i kompletności wpisów. Wpis może mieć `source` (plik źródłowy szablonu, gdy różni się od ścieżki docelowej); manifest nie zawiera pól spoza schematu, w szczególności nie deklaruje własnego SHA commita.

## Skrypt `standard_sync.js`

Node.js (CommonJS, biblioteka standardowa, bez zależności), minimum Node 22. Pliki: `.github/standard/standard_sync.js` i `.github/standard/common/params.js` (walidator pliku parametrów). Skrypt jest plikiem `critical`: kopiowany bez zmian.

```bash
node .github/standard/standard_sync.js check [--root .]
node .github/standard/standard_sync.js check --verify-overrides [--root .]
node .github/standard/standard_sync.js check --self [--root .]
node .github/standard/standard_sync.js apply --version v1.0.0 [--sha <pełny SHA>] [--root .] [--dry-run]
```

- `check` porównuje pliki konsumenta z manifestem wersji zapisanej w `.github/repo-standard.json` (manifest jest pobierany po przypiętym pełnym SHA).
- `check --verify-overrides` dodatkowo sprawdza stan zgłoszeń odstępstw przez REST API GitHuba (sekcja „Odstępstwa”). Wymaga zmiennych `GITHUB_REPOSITORY` (`wlasciciel/repo`) i `GITHUB_TOKEN` (uprawnienie odczytu zgłoszeń); brak którejkolwiek to kod 2. Bez tej flagi `check` nie używa sieci poza pobraniem manifestu i żadne odstępstwo nie jest uznawane.
- `check --self` działa w repozytorium wzorca: porównuje `manifest.json` z własnymi plikami, pilnuje schematu i kompletności wpisów (plik objęty katalogami wzorca, a niewpisany do manifestu, to rozjazd) oraz sprawdza `overrides` z lokalnego pliku parametrów, jeśli istnieje.
- `apply --version` zamienia tag na pełny SHA commita, pobiera manifest i WSZYSTKIE pliki po tym SHA (tylko https, bez tokenu, przekierowania wyłącznie na ten sam host i https; nie ma wyjątku dla http), sprawdza w pamięci sumy SHA-256, ścieżki, schemat manifestu i zgodność wersji manifestu z tagiem. Dopiero po pełnej weryfikacji zapisuje pliki i na końcu `.github/repo-standard.json`. Błąd na dowolnym etapie pobierania lub weryfikacji oznacza zero zmian w repozytorium, także w pliku parametrów. Pliki z odstępstwem poprawnym składniowo i niewygasłym są pomijane (patrz „Odstępstwa”). Z `--sha` obok `--version` SHA tagu musi być równy podanemu.
- Kody wyjścia: 0 zgodne, 1 rozjazd, 2 błąd działania (sieć, zły manifest, zły plik parametrów, odmowa zapisu). Fail-closed.

Bezpieczeństwo zapisów (wszystkie zapisy, także `.github/repo-standard.json`): odmowa ścieżek spoza katalogu repozytorium (`..`), ścieżek w `.git` oraz dowiązań symbolicznych w pliku docelowym i w dowolnym katalogu nadrzędnym. Zapis idzie przez plik tymczasowy w tym samym katalogu (otwarty z wykluczeniem istniejącego pliku, a na platformach, które to wspierają, także dowiązania) i `rename`, po ponownej kontroli ścieżki bezpośrednio przed zapisem. Zostaje wąskie okno wyścigu między ostatnią kontrolą a `rename`, którego bez wsparcia systemu plików nie da się zamknąć; dlatego skrypt jest przeznaczony do repozytorium, w którym nikt inny nie zmienia struktury katalogów w trakcie działania.

Awaria w trakcie wielu zapisów: przed zapisem skrypt zapamiętuje poprzednią treść każdego pliku i przy błędzie przywraca je w odwrotnej kolejności. Wynik jest jawny: komunikat „częściowa awaria zapisu” z listą plików zapisanych, przywróconych i nieprzywróconych (kod 2). Gdy przywrócenie samo zawiedzie, lista wskazuje pliki do ręcznej naprawy z `git checkout`.

## Odstępstwa (`overrides`)

Odstępstwo pozwala plikowi konsumenta odbiegać od wzorca przez ograniczony czas, gdy konsument czeka na poprawkę we wzorcu (sekcja „Poprawka znaleziona u konsumenta”). Dotyczy wyłącznie wpisów manifestu z `overridable: true`; plików `critical` nie obejmuje nigdy.

**Składnia** (sprawdza każdy `check`, `check --self` i `apply`): plik z manifestu z `overridable: true` i bez `critical`; `issue` w postaci `wlasciciel/repo#nr`; `until` istniejącą datą, nie wcześniejszą niż dziś (UTC) i nie dalszą niż 90 dni; niepusty `reason`; ścieżka bez powtórzeń. Błąd składni to kod 2 w `apply` i rozjazd w `check`.

**Uznanie** (tylko `check --verify-overrides`): odstępstwo jest uznane, gdy jednocześnie:
1. składnia jest poprawna, a termin nie minął,
2. `issue` wskazuje zgłoszenie w TYM SAMYM repozytorium co kontrolowane (`GITHUB_REPOSITORY`; `GITHUB_TOKEN` nie czyta innych prywatnych repozytoriów, a odstępstwo odsyłające gdzie indziej nie jest uznane),
3. odpowiedź `GET /repos/{repo}/issues/{nr}` opisuje zgłoszenie, a nie PR (brak pola `pull_request`), z zgodnym numerem, stanem `open` i etykietą `audit:ok`.

Uznane odstępstwo wyłącza kontrolę rozjazdu tego jednego pliku. Każde inne (brak zgłoszenia, zgłoszenie zamknięte, brak `audit:ok`, PR zamiast zgłoszenia, inne repozytorium) jest nieuznane: plik jest sprawdzany tak, jakby odstępstwa nie było, a powód trafia do raportu. Zamknięcie zgłoszenia albo utrata `audit:ok` (edycja treści zgłoszenia cofa audyt) kończy odstępstwo od następnej kontroli.

**Błąd API** (sieć, limit zapytań, status inny niż 200, przekierowanie, odpowiedź niebędąca obiektem JSON, zbyt duża odpowiedź) to kod 2 i brak jakiegokolwiek uznania, nie „cicho bez odstępstwa” i nie „uznane”. Token jest wysyłany wyłącznie na `https://api.github.com`, nie jest zapisywany do raportu ani logu, a przekierowania nie są śledzone.

**`apply`** pomija pliki z odstępstwem poprawnym składniowo i niewygasłym, z komunikatem „pominięto (odstępstwo ..., stan zgłoszenia zweryfikuje kontrola)”. `apply` nie używa sieci poza pobraniem wzorca, więc stanu zgłoszenia nie zna; autorytetem jest `check --verify-overrides`: pominięcie bez uznanego odstępstwa kończy się rozjazdem w kontroli, nie cichym nadpisaniem ani cichym zatwierdzeniem. Pozostałe pliki są zapisywane jak zwykle.

**Odnowienie** to nowy wpis `until` (najwyżej 90 dni od dnia zmiany) w zwykłym PR; zmiana `overrides` jest zmianą plików bramek i wymaga nowego audytu zgłoszenia oraz jawnej akceptacji w werdykcie PR.

## Aktualizacja wzorca w konsumencie

Nowe wydanie nie zmienia konsumentów samo. Aktualizacja to zwykły PR (Draft) w konsumencie, z jego CI i audytem: `apply --version vX.Y.Z`, wynik `check` przed i po w opisie, jedno wydanie na PR; przy skoku o więcej niż jedno wydanie przejrzyj notatki wszystkich pośrednich. Cofnięcie wersji to też zwykły PR, z uzasadnieniem i jawną akceptacją w werdykcie.

`GITHUB_TOKEN` nie ma uprawnienia do zmiany plików w `.github/workflows`, więc automatyczne PR-y aktualizacji wymagałyby innego mechanizmu. Rozważone opcje:

| opcja | ocena |
| --- | --- |
| A. agent robi PR ręcznie (`apply`) | zero nowych sekretów, działa teraz; zależy od uwagi człowieka |
| B. automat z osobistym tokenem w sekrecie | odrzucona: token osoby z prawem zapisu do workflow we wszystkich repozytoriach, związany z kontem |
| C. aplikacja GitHub organizacji (krótkotrwały token, uprawnienia `contents`, `pull-requests`, `workflows` tylko na repozytoriach konsumentów) | odłożona do osobnego zgłoszenia po pilocie: klucz aplikacji pozwala zmieniać workflow w wielu repozytoriach (duży promień rażenia); wymaga zgody właściciela |
| D. zgłoszenie „Rozjazd wzorca” z gotowym poleceniem `apply` | dostarcza wejście dla A bez nowych uprawnień |
| E. reguła organizacji „Require workflows” | nie zastępuje plików (szablony, skrypty, `dependabot.yml`) i zmienia model „kopia z sumą”; poza zakresem |

Obowiązuje A z D. Ewentualna opcja C: tylko PR Draft, nigdy scalanie, żadnych uprawnień do ustawień ani sekretów, a PR przechodzi ten sam audyt co zwykły.

## Kolejność wdrożeń

Wdrożenia idą falami; przejście do kolejnej wymaga kryteriów poprzedniej i akceptacji koordynatora.

0. **Pilot** na prywatnym repozytorium próbnym, z prawdziwym zestawem reguł gałęzi (nie atrapą API) i wydaniem wstępnym. Pilot jest operacją właściciela na tym repozytorium; wymagana kontrola kontroli rozjazdu jest włączana dopiero po wynikach pilota i jako odrębna operacja właściciela. Kryteria i dowody: zgłoszenie dystrybucji.
1. Małe repozytoria z najprostszym zestawem workflow. Kryterium: jedno pełne wydanie (adopcja i jedna aktualizacja) bez ręcznych napraw skryptu.
2. Repozytoria z istniejącą bramką audytu i `review-gate`. Kryterium: różnice behawioralne starych kopii rozstrzygnięte (poprawka do wzorca albo odstępstwo z terminem), zero odstępstw bez zgłoszenia.
3. Największe repozytorium produktowe, po fali 2 i po rozstrzygnięciu różnic w etykietach.

Repozytorium, którego domyślna gałąź nie jest `main`, albo będące rozwidleniem cudzego projektu, dostaje osobną ocenę przed adopcją. Nowy fałszywy alarm „czerwone bez realnego rozjazdu” wstrzymuje kolejne adopcje do poprawki wzorca.

## Poprawka znaleziona u konsumenta

Plik wzorca w konsumencie jest `exact`: lokalna łata to rozjazd, więc cichej lokalnej poprawki nie ma.

1. Błąd albo lepsze zachowanie zgłaszasz jako zgłoszenie w TYM repozytorium (element, wersja wzorca, odtworzenie, proponowana zmiana, wpływ na inne repozytoria), bez prywatnych danych: opisujesz zachowanie, bez odnośników do prywatnych zasobów. Dalej zwykły audyt zgłoszenia i PR.
2. Gdy konsument czeka na wydanie: odstępstwo na plik `overridable` z terminem możliwie krótkim i własnym zgłoszeniem w konsumencie, które w treści wskazuje zgłoszenie wzorca (odsyłacz tekstowy; pole `issue` musi wskazywać zgłoszenie konsumenta).
3. Po wydaniu z poprawką: aktualizacja, usunięcie odstępstwa i zamknięcie zgłoszenia konsumenta w tym samym PR.
4. Poprawka w pliku `critical` nigdy nie ma odstępstwa; blokada konsumenta oznacza wydanie poprawkowe.

## Różnice między repozytoriami

| różnica | mechanizm | przykład |
| --- | --- | --- |
| dane (lista, wartość, data) | parametr w `.github/repo-standard.json` albo plik `param` | daty aktywacji audytu i triage, lista jobów strażnika |
| dopisywane przez konsumenta do wspólnego pliku | rodzaj `block` | inne ekosystemy w `dependabot.yml` |
| punkt wyjścia, potem swoje | rodzaj `seed` z kontraktem | szablony treści, kategorie szkiców wydań |
| zachowanie lepsze u konsumenta | zgłoszenie do wzorca, do wydania ewentualnie odstępstwo | lepszy sposób ustalania autora |
| zachowanie naprawdę specyficzne | workflow lokalny o nazwie innej niż pliki wzorca, poza manifestem | budowa wydań produktu, wdrożenia |

Nowy parametr to zmiana schematu pliku parametrów (`critical`) i wymaga wydania. Workflow lokalny nie nosi nazwy pliku z manifestu.

### Testy

```bash
node --test "tests/*.test.js"
node .github/standard/standard_sync.js check --self
```

Testy używają wyłącznie danych syntetycznych i lokalnego serwera https z certyfikatem wygenerowanym na czas testu (potrzebny `openssl`; bez niego testy sieciowe są pomijane z jawnym komunikatem). Test dokumentacji pilnuje, żeby README, `THIRD_PARTY.md` i `.github/` nie odsyłały do innej implementacji synchronizatora niż Node.js. Test polityki workflow sprawdza przypięcie akcji do pełnego SHA, `permissions: {}` na poziomie workflow i literalny runner GitHub-hosted.

### CI tego repozytorium

`.github/workflows/ci.yml`: `tests` (Node 22: testy i `check --self`), `privacy` (`scripts/ci/privacy-scan.sh`: ścieżki lokalne, katalogi domowe, adresy e-mail, identyfikatory zgłoszeń w prywatnych repozytoriach; z lokalnym plikiem wzorców spoza repozytorium, wskazanym zmienną `PRIVACY_PATTERNS_FILE`, także zadane nazwy; wzorce nie trafiają do Git ani do logów) i `secret-scan` (gitleaks z przypiętą sumą SHA-256 i kontrolą ujemną na sztucznym tokenie). Skan prywatności z lokalnym plikiem wzorców jest bramką przed wydaniem; w CI biegnie bez niego.

## Bramka audytu zgłoszeń

Pliki: `.github/standard/audit/issue-audit-gate.js` (reconciler i CLI), `issue-audit-sides.js` (ustalanie strony autora i werdyktu), `issue-audit-fetch.js` (odczyt przez GraphQL), `issue-audit-html.js` (czytnik HTML-a tabeli Triage) oraz `.github/workflows/issue-audit.yml`. Wszystkie są `critical` i `exact` w manifeście. Node.js, wyłącznie biblioteka standardowa, bez zależności.

**Model.** Każde uruchomienie czyta bieżący stan zgłoszenia i wylicza docelową etykietę (`audit:pending`, `audit:ok`, `audit:changes`), a potem dopiero porównuje ją z obecną. Zdarzenie może zostać anulowane przez kolejne, więc wynik nie zależy od tego, które zdarzenie obudziło bieg. Workflow reaguje na `issues` (`opened`, `edited`, `labeled`, `unlabeled`, `reopened`) i `issue_comment` (`created`, `edited`, `deleted`). Komentarze innych niż właściciel, członek lub współpracownik są odrzucane w warunku jobu bez czytania ich treści, a komentarze pod PR-ami są pomijane. Grupa współbieżności `issue-audit-<numer>` obejmuje przepuszczone zdarzenia, odrzucone dostają osobną grupę jednorazową i nie anulują niczego.

**Autor.** Strona autora wynika z trzech sygnałów: podpisu (`_— Claude Code (agent lokalny[, rola])_` albo `_— ChatGPT_`), etykiety `by:agent` i aplikacji, przez którą powstała treść. Rola w podpisie ma znaczenie tylko w ostatniej niepustej linii. Niezgodność sygnałów jest brakiem ważnego werdyktu.

**Werdykt jest ważny**, gdy spełnia wszystkie warunki: nie był edytowany (nieznany stan edycji liczy się jak edycja), pochodzi od strony przeciwnej autorowi, jest nowszy niż bariera rewizji zgłoszenia (ostatnia edycja treści, a bez niej data utworzenia) i pochodzi od konta o roli OWNER, MEMBER albo COLLABORATOR. Werdykt wydany przed uzupełnieniem triage jest nieważny: bramka triage jest wyznaczana z osi czasu etykiet. Pominięte werdykty trafiają do logu jako kody powodów z liczbami, bez treści komentarzy.

**Parametry.** Daty `audit.active_since` i `triage.active_since` pochodzą wyłącznie z `.github/repo-standard.json` (walidator `common/params.js`); w kodzie i w YAML nie ma wartości domyślnych. Pusty napis `""` w polu oznacza świadome wyłączenie tej jednej części: kod wyjścia 0, zero zmian, linia logu `wylaczone parametrem <pole>`. Brak pola, `null`, zły format albo nieistniejąca data to kod 2 i zero zmian.

**Triage.** Tabela „Triage” jest czytana z `bodyHTML`, czyli z HTML-a wyrenderowanego przez GitHuba, nie z surowego Markdowna. Wymagane rodziny to P, T i area; etykieta musi pasować dokładnie (`P0`-`P4`, `T1`-`T3`, `area:*`). Etykieta `needs-triage` jest nakładana i zdejmowana przez bramkę.

**Czytnik HTML-a.** Jeden przebieg po znakach ze stosem otwartych elementów, bez wyrażeń regularnych z cofaniem. Tekst pod dowolnie zagnieżdżonym `del`, `s` albo `strike` jest ukryty. Czego czytnik nie rozumie, to błąd z kodem (fail-closed): `niezamkniety-znacznik`, `niezamkniety-komentarz`, `nieoczekiwany-znak`, `za-duzo-znakow`, `za-duzo-tokenow`, `zle-zamkniecie`, `niezamkniety-element`, `tag-spoza-listy`, `atrybut-ukrywajacy`. W komórkach etykiety i wartości obowiązuje lista dozwolonych tagów i odrzucenie atrybutów `hidden`, `style`, `aria-hidden`. Encje są rozwijane po rozbiorze.

**Kontrola etykiet przed zmianą.** Wymagane są etykiety audytu (gdy audyt jest aktywny), `needs-triage` (gdy triage jest aktywny) i etykiety wskazane w tabeli. Brak którejkolwiek to STOP: kod 2, lista nazw w komunikacie, zero zmian. Bramka nigdy nie tworzy etykiet. Odczyt etykiet zgłoszenia ma limit `labels(first:100)`.

**Wartości `quality_gate`** w pliku parametrów tego repozytorium: workflow `ci.yml`, joby `tests`, `privacy`, `secret-scan`, wymagane przy `pull_request`, `push` i `workflow_dispatch`.

**Konwencje.** Podpisy i nagłówki tabeli Triage są po polsku (nazwy to część kontraktu). Etykiet `audit:*` nie ustawia się ręcznie.

**Uruchomienie i testy.**

```bash
node .github/standard/audit/issue-audit-gate.js --issue 5 --dry-run
node --test "tests/*.test.js"
```

Testy obejmują czytnik HTML-a (w tym model wyczerpujący wszystkie ciągi tokenów do długości 6), reconciler, parametry, kontrolę etykiet, log pominiętych werdyktów i kontrakt workflow. Pomiar mutacyjny jest wykonywany Strykerem na kopii poza repozytorium.

## Etykiety

Pliki: `.github/standard/labels/labels-core.json` (rdzeń), `.github/standard/labels/labels_sync.js` (walidacja, plan, synchronizacja) i `.github/workflows/labels-sync.yml`. Wszystkie trzy są `exact` i `critical` w manifeście. Node.js, wyłącznie biblioteka standardowa, bez zależności.

**Rdzeń i część lokalna.** Rdzeń to etykiety, na których opiera się proces: priorytety `P0`-`P4`, ryzyka `T1`-`T3`, `blocked`, `needs-triage`, `by:agent` i `audit:pending`, `audit:changes`, `audit:ok`. Konsument kopiuje je bez zmian (opisy w ASCII z łącznikiem `-`, kolory stałe w rodzinach). Resztę opisuje lokalny plik `.github/labels.json`: `repo`, obszary `area:*` (co najmniej jeden), własne rodziny, klasyfikacja etykiet cudzych (`system` dla domyślnych etykiet GitHuba, `foreign` dla etykiet integracji) i `migrations`. Plik lokalny NIE jest wpisem `manifest.json`: `apply` go nie tworzy, nie nadpisuje i nie sprawdza jego sumy, a `check --self` go nie liczy do rozjazdu. Jego kontrakt (schemat, brak redefinicji nazw rdzenia, spójność prefiksów i kolorów rodzin, minimum jedna etykieta `area:`, `repo` zgodne z `GITHUB_REPOSITORY`) sprawdza `labels_sync.js check`, a brak pliku to błąd. Rozjazd rdzenia wykrywa `standard_sync.js check`; zmiany pliku lokalnego nie wykrywa, bo ta część należy do konsumenta. Przykład minimalnego pliku lokalnego: [`.github/labels.json`](.github/labels.json) w tym repozytorium.

```json
{
  "schema": 1,
  "repo": "wlasciciel/nazwa",
  "families": { "area": { "prefix": "area:", "color": "0E8A16" } },
  "labels": [ { "name": "area:docs", "color": "0E8A16", "family": "area", "description": "Dokumentacja." } ],
  "system": ["bug", "documentation", "enhancement"],
  "foreign": [],
  "migrations": { "rename": [], "delete": [] }
}
```

**Polecenia.**

```bash
node .github/standard/labels/labels_sync.js check
node .github/standard/labels/labels_sync.js diff [--live plik.json] [--strict]
node .github/standard/labels/labels_sync.js sync [--dry-run]
```

`check` działa offline. `diff` porównuje manifest z żywym stanem (z `--strict` rozjazd to kod 1). `sync` zapisuje zmiany; `--dry-run` tylko planuje i odczytuje użycie etykiet do usunięcia. Repozytorium: `--repo` albo `GITHUB_REPOSITORY`. Kody wyjścia: 0 zgodne, 1 rozjazd albo odmowa (konflikt nazw, etykieta w użyciu), 2 błąd działania (zły manifest, brak pliku, błąd sieci albo uprawnień). Walidacja i kontrole przed zapisem nie zostawiają żadnego zapisu.

**Walidacja.** Nazwa do 50 znaków, opis (niepusty) do 100, kolor 6 znaków hex, tekst w NFC, bez znaków sterujących, bez U+FFFD i bez pauz w opisie; unikalność bez względu na wielkość liter; prefiks rodziny należy tylko do jej etykiet; etykieta lokalna nie może mieć nazwy rdzenia ani prefiksu rodziny rdzenia (`audit:`, `by:`); nieznane pola w plikach to błąd.

**Etykiety nieznane.** Etykieta w repozytorium spoza rdzenia, pliku lokalnego, `system` i `foreign` jest niesklasyfikowana: łamie zgodność (kod 1 z `--strict` i po zapisie), ale nigdy nie jest usuwana ani zmieniana. Etykieta z `system` albo `foreign` nieobecna w repozytorium jest tylko odnotowana.

**Zapis w dwóch fazach.** API GitHuba nie jest transakcyjne, więc skrypt nie obiecuje atomowości, tylko bezpieczny przebieg i możliwość wznowienia. Faza 1 (bez zapisu): walidacja, odczyt stanu, pełny plan, sprawdzenie konfliktów, odczyt użycia każdej etykiety do usunięcia i próba zapisu (aktualizacja istniejącej etykiety do jej własnych wartości). Faza 2: operacje w kolejności zmiana nazwy, utworzenie, poprawka, usunięcie, z linią logu dla każdej. Pierwszy błąd (np. 429, 403, 5xx) przerywa zapis kodem 2 i usunięcia nie są wykonywane. Ponowny bieg liczy plan od nowa ze stanu żywego, więc nie dubluje etykiet. Po zapisie skrypt czyta stan jeszcze raz i porównuje z manifestem; rozjazd to kod 1. Odczyt etykiet i zgłoszeń stronicuje do końca (`gh api --paginate`): błąd na dowolnej stronie albo wiersz, którego nie da się odczytać, to kod 2.

**Rdzeń nieusuwalny, usuwanie lokalne.** Wpis w `migrations.delete` albo `migrations.rename` z nazwą rdzenia (w dowolnej wielkości liter) jest błędem walidacji, a wpis w `delete` musi być napisem: nie ma żadnej flagi „usuń mimo użycia”. Zmiana albo usunięcie etykiety rdzenia wymaga nowego wydania wzorca w wersji MAJOR, osobnego zgłoszenia i dowodu zachowania historii audytu. Usunięcie etykiety lokalnej wykonuje się tylko wtedy, gdy żadne zgłoszenie ani PR (wszystkie stany) jej nie ma: odczyt w fazie 1 i ponownie tuż przed usunięciem; etykieta w użyciu zatrzymuje całość (kod 1). Usunięcie etykiety w użyciu to osobna decyzja właściciela i ręczne zdjęcie przypisań poza skryptem.

**Workflow.** `push` na domyślną gałąź (zmiany manifestu etykiet, skryptu albo workflow) uruchamia zapis; `pull_request` uruchamia tylko `check` offline, bez tokenu; `workflow_dispatch` ma `dry_run` domyślnie `true`. Zapis jest warunkiem joba na `refs/heads/main` i bez `dry_run`; inne uruchomienia biegną jako plan z `issues: read`. `permissions: {}` na poziomie workflow, minimalne uprawnienia w jobach, akcje na pełnym SHA, `persist-credentials: false`, `ubuntu-24.04`, token tylko przez `env`.

**Zgodność z bramką audytu.** Bramka audytu nie tworzy etykiet i zatrzymuje się, gdy brakuje `audit:*`, `needs-triage` albo etykiet z tabeli „Triage”. Kolejność u konsumenta: najpierw synchronizacja etykiet, potem włączenie bramki. `area:*` z tabeli „Triage” musi istnieć w pliku lokalnym. Test zgodności pilnuje, żeby etykiety wymagane przez bramkę były w rdzeniu.

**Uruchomienie testów.**

```bash
node --test "tests/labels-*.test.js"
```

Testy używają atrapy klienta GitHub i danych syntetycznych, bez sieci i bez `gh`; testy `apply` używają lokalnego serwera https jak pozostałe testy wzorca. Pomiar mutacyjny skryptu jest wykonywany Strykerem.

## Kontrola rozjazdu (`standard-drift`)

Workflow `.github/workflows/standard-drift.yml` i moduły w `.github/standard/drift/` (`drift_run.js`, `drift_core.js`, `drift_api.js`, `commit_status.js`; ostatni to wspólny mechanizm commit status, wołany też przez inne kontrole wymagane na HEAD PR) to pliki `critical`, `exact`: konsument kopiuje je bez zmian i nie ma dla nich odstępstwa. Kontrola niczego nie zapisuje do plików repozytorium; jedyne zapisy to commit status na HEAD PR i jedno zgłoszenie „Rozjazd wzorca”. Do ocen używa tego samego `evaluateConsumer` co `standard_sync.js check --verify-overrides`: pobiera manifest wersji z pliku parametrów, porównuje pliki i sprawdza stan zgłoszeń odstępstw przez API (błąd API to kod 2, nigdy „brak rozjazdu”).

| zdarzenie | job (nazwa) | uprawnienia | co robi |
| --- | --- | --- | --- |
| `pull_request_target` (każdy PR, bez filtra ścieżek) | `drift-pr` | `contents`, `issues`, `pull-requests`: read; `statuses`: write | status `standard-drift` na HEAD PR |
| `push` na domyślną gałąź | `drift-push` | jak wyżej | reconciler statusów otwartych PR i kontrola samej gałęzi |
| `schedule` (sobota), `workflow_dispatch` | `drift-check` | `contents`, `issues`: read | kontrola domyślnej gałęzi, czerwone przy rozjeździe |
| `schedule` (sobota) | `drift-issue` | `contents`: read; `issues`: write | jedno zgłoszenie „Rozjazd wzorca” |

Poziom workflow ma `permissions: {}`, brak sekretów, wszystkie wartości ze zdarzenia idą przez `env`, a joby mają inne nazwy niż kontekst statusu (status i check o tej samej nazwie musiałyby przejść oba, [dokumentacja](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks)). Kody wyjścia skryptu: 0 zgodne, 1 rozjazd, 2 błąd działania.

### Kontrola PR i status

- Kod pochodzi z domyślnej gałęzi (`pull_request_target` bierze workflow i domyślny checkout z bazy, [dokumentacja](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)). HEAD PR jest wyłącznie danymi: pliki wzorca i plik parametrów są czytane przez REST (`contents`) do katalogu tymczasowego pod ścieżkami z zaufanego manifestu, nic stamtąd nie jest wykonywane, a nazwy plików PR służą tylko do porównania napisów. Rodzaj każdego wpisu rozstrzyga rekursywna lista drzewa Git commita HEAD (`git/trees`), nie `contents`, bo `contents` dla dowiązania do zwykłego pliku w repozytorium zwraca treść celu ([dokumentacja](https://docs.github.com/en/rest/repos/contents#get-repository-content)). Pobierany jest wyłącznie zwykły plik (tryb `100644` albo `100755`); dowiązanie (`120000`), moduł (`160000`) albo katalog w miejscu pliku to odmowa z trybem w wyniku. Tak samo katalog nadrzędny obecny w drzewie, ale nie jako katalog (dowiązanie, moduł): plik pod nim nie występuje w drzewie, a odmowa obowiązuje także wtedy, gdy plik ma uznane odstępstwo. Lista drzewa obcięta przez API (bardzo duże repozytorium) albo z powtórzoną ścieżką to błąd działania, nigdy sukces. Plik zbyt duży dla API to błąd działania.
- Status jest jawny: `POST /statuses/{sha}` z kontekstem `standard-drift` na HEAD odczytany przez API w czasie biegu. Najpierw `pending`, na końcu `success` albo `failure`. Przed zapisem wyniku skrypt czyta HEAD PR jeszcze raz: gdy się zmienił, wyniku nie zapisuje (nowy commit ma własny bieg). Błąd działania zapisuje `failure`; workflow zawieszony, anulowany albo pominięty zostawia `pending` albo brak statusu, a to nie jest sukces.
- Wczesne wyjście: PR, który nie zmienia (ani nie przenosi) pliku z manifestu ani niczego w `.github/`, dostaje `success` bez pobierania plików. Lista plików PR obcięta przez API (3000) liczy się jak dotknięcie.
- Zaufany pin (`standard.version`, `standard.sha`) pochodzi z pliku parametrów domyślnej gałęzi. Pin z HEAD PR obowiązuje tylko wtedy, gdy wersja jest tagiem wydania w tym repozytorium, a SHA jest commitem tego tagu; wtedy wynik zawiera notatkę o zmianie wersji. Zgodę na samą zmianę wzorca wydaje werdykt audytu z linią `Wzorzec: <wersja> <pełny SHA>` (sekcja „Zaufanie do kodu bramek”). Pin nieuznany to rozjazd i sprawdzenie względem pinu bazy.
- PR do gałęzi innej niż domyślna jest poza zakresem i nie dostaje statusu.
- Repozytorium wzorca (tryb self): samo nie konsumuje własnego wydania, więc zostaje przy pinie zastępczym `v0.0.0` także po pierwszym wydaniu, a kontrola konsumenta nie ma tu zastosowania. Wszystkie cztery polecenia (`pr`, `push`, `check`, `issue`) kończą się wtedy jawnym N/A, kodem 0 i bez żadnego żądania do `raw`; `pr` zapisuje `success` z opisem N/A, `push` nie przelicza statusów otwartych PR, `issue` nie zakłada ani nie zamyka zgłoszeń rozjazdu, a wynik `pr` nie zależy od przesunięcia bazy. Tryb rozpoznaje wyłącznie `GITHUB_REPOSITORY` (ustawia Actions) porównane ze stałą z kodu domyślnej gałęzi (dokładna nazwa `CityCouriers/repo-standard`), nigdy plik parametrów, pin ani dane HEAD PR. W każdym innym repozytorium pin zerowy albo nieistniejący pozostaje błędem (kod 2). N/A nie zastępuje kontroli własnych plików: `check --self` w CI zostaje.

### Zmiana domyślnej gałęzi (reconciler) i granica gwarancji

Po `push` na domyślną gałąź job `drift-push` robi dwie rzeczy. Krok 1: ustawia `pending` (opis zawiera skrót SHA nowej bazy) na HEAD każdego otwartego PR do tej gałęzi, zanim cokolwiek przeliczy. Krok 2: przelicza kontrolę dla pary (HEAD PR, nowa baza) i zapisuje wynik; przelicza najwyżej 25 PR (stała `MAX_RECALC`), reszta zostaje `pending` z komunikatem w podsumowaniu przebiegu, a kolejny `push` albo ręczne uruchomienie ją domknie. Na końcu sprawdza samą domyślną gałąź: rozjazd po scaleniu czerwieni bieg. Błąd zapisu albo odczytu kończy się `pending` albo `failure`, nigdy `success`. Z `drift.strict: true` (konsument wymusza w rulesecie „wymagaj aktualnej gałęzi”) reconciler niczego nie przelicza, bo robi to GitHub.

**Granica gwarancji: proces nie jest atomowy.** Przy `strict: false` wcześniejszy `success` na tym samym HEAD pozwala scalić PR w oknie między zmianą bazy a krokiem 1. Wpis SHA bazy w opisie statusu nie jest przez GitHub egzekwowany. Ryzyko okna jest przyjęte decyzją właściciela z 2026-11-15 („Tak, przyjmuję”) w wariancie z dwoma zabezpieczeniami: `pending` jako pierwszy krok i kontrola samej domyślnej gałęzi po scaleniu. Długość okna mierzy pilot. Kolejka scalania (`merge_group`) dałaby kontrolę atomową i jest tylko opisaną alternatywą.

### Zgłoszenie „Rozjazd wzorca”

Co sobotę job `drift-issue` utrzymuje jedno zgłoszenie. Własne zgłoszenie to otwarte, nie PR, autor `github-actions[bot]`, z etykietami `P3`, `T1`, `area:process`, `by:agent`, z `<!-- repo-standard-drift -->` w pierwszej linii (cudzy znacznik jest ignorowany). Przy rozjeździe: brak zgłoszenia, zakłada; jest, nadpisuje treść i dopisuje komentarz tylko gdy zmienił się odcisk listy różnic (stabilny rozjazd nie generuje komentarzy co tydzień). Gdy rozjazdu nie ma, zamyka zgłoszenie komentarzem „rozjazd ustał”. Więcej niż jedno otwarte to anomalia: prowadzi najstarsze i kończy się kodem 1. Błąd kontroli niczego nie zmienia (kod 2). Etykiety leżą poza zakresem bramki audytu, więc zgłoszenie nie wymaga audytu. Treść zawiera wersję, listę różnic w bloku kodu, polecenie `apply --version` i odsyłacz do sekcji „Poprawka znaleziona u konsumenta”.

### Czego kontrola jeszcze nie robi

- Nie ostrzega o odstępstwach wygasających w ciągu 14 dni ani nie podaje, że jest nowsze wydanie (zależy od procesu wydań); obie pozycje są odłożone do rozstrzygnięcia przed zamknięciem zgłoszenia dystrybucji.
- Nie jest wymaganą kontrolą u żadnego konsumenta, dopóki pilot na prawdziwym zestawie reguł gałęzi nie da GO, i to jest osobna operacja właściciela. Pilot sprawdza m.in. przypisanie statusu do HEAD PR, próbę scalenia w oknie reconcilera i PR z forka (czytanie plików HEAD forka przez API bazy), czego testy na atrapie API nie dowodzą.
- Repozytorium publiczne: GitHub domyślnie blokuje tam `pull_request_target`, więc ten workflow potrzebuje polityki Actions (sekcja „Skan sekretów”, część „Repozytoria publiczne”).
- Wymaga `gh` na runnerze (jest na `ubuntu-24.04`) i tokenu `github.token` z uprawnieniami z tabeli.

### Granice zaufania (świadome decyzje projektowe)

- **Baza przesunięta w trakcie biegu:** przed zapisem wyniku przebieg porównuje czubek domyślnej gałęzi z `GITHUB_SHA`. Różnica oznacza brak zapisu: status zostaje `pending`, a wynik dla nowej bazy ustawia reconciler (albo kolejny bieg). Dzięki temu spóźniony bieg nie nadpisuje `pending` ani `failure` ustawionego po zmianie bazy.
- **Zmiana gałęzi bazowej PR:** wyzwalacz obejmuje `edited`, ale job biegnie tylko przy zmianie bazy (`changes.base`), więc PR przestawiony na domyślną gałąź dostaje status, a zwykła edycja tytułu nic nie uruchamia.
- **Odstępstwo uznaje otwarte zgłoszenie z `audit:ok` wpisane w HEAD:** kontrola nie wiąże zgłoszenia ze ścieżką ani z PR. Zatwierdzenie zakresu odstępstwa należy do `review-gate` (zgłoszenie #7, decyzja D3); utwardzenie wiązania śledzi zgłoszenie dotyczące API odstępstw.
- **Cofnięcie pinu do starszego wydania** jest uznawane, jeśli wersja rozwiązuje się w API wzorca do tego samego SHA (wycofanie przez zwykły PR jest kryterium pilota). Zgodność linii `Wzorzec:` sprawdza `review-gate`.
- **Status `standard-drift` jest zwykłym commit statusem:** zapisać go może każdy z uprawnieniem `statuses: write`. To granica modelu uprawnień repozytorium, nie kontroli; wyznaczają ją ruleset i dostęp do zapisu. Po zmianie bazy poprzedni wynik na tym samym SHA obowiązuje do chwili, gdy reconciler ustawi `pending` (okno nieatomowe, przyjęte 2026-11-15).

### Źródła wzorca

Rozwiązania do wykrywania rozjazdu istnieją (harmonogram tygodniowy i jedno zgłoszenie ze stałym znacznikiem, aktualizowane w miejscu zamiast duplikatów), na przykład [BaseCoat: version drift](https://ivegamsft.github.io/basecoat/guides/version-drift/) i [repo-file-sync-action](https://github.com/BetaHuhn/repo-file-sync-action) (to ostatnie otwiera PR z plikami, czego świadomie nie robimy: `GITHUB_TOKEN` nie zapisuje workflow). Bierzemy: jedno zgłoszenie aktualizowane w miejscu i odcisk zmian. Nie bierzemy: automatycznego PR (sekcja „Aktualizacja wzorca w konsumencie”) ani nowej zależności. Wymagane kontrole i `pull_request_target`: dokumentacja GitHuba (linki wyżej). Dla statusu wymaganego na HEAD przyjęliśmy jawny commit status, bo wynik natywnego checka `pull_request_target` nie musi być przypisany do HEAD PR; pilot to potwierdza albo odrzuca.

## Skan sekretów (`secret-scan`)

Workflow `.github/workflows/secret-scan.yml` oraz pliki w `.github/standard/secret-scan/` (`scan.sh`, `scan_status.js`, `validate-config.js`) to pliki `critical`, `exact`: konsument kopiuje je bez zmian i nie ma dla nich odstępstwa. Skaner to gitleaks z przypiętą wersją i sumą SHA-256 archiwum (sprawdzaną przed rozpakowaniem), pobierany z `--proto '=https' --tlsv1.2`. Wersja i suma są w jednym miejscu: `scan.sh`. Skrypt `scan_status.js` używa wspólnego modułu statusu `.github/standard/drift/commit_status.js`.

**Forma: osobny plik, nie job w `ci.yml`.** `standard_sync` porównuje pliki całe po sumie, a `ci.yml` każdy konsument ma inny, więc job w nim wymagałby rodzaju `block` i trudnego do pilnowania rozjazdu bloku. Osobny plik ma własne wyzwalacze (harmonogram, push, ręczne) i własną współbieżność, a tylko on daje zaufany wyzwalacz `pull_request_target` bez wpływu na resztę CI uruchamianą z kodu PR.

| zdarzenie | job (nazwa) | uprawnienia | co robi |
| --- | --- | --- | --- |
| `pull_request_target` (opened, synchronize, reopened, ready_for_review) | `start` | `contents`: read; `pull-requests`: read; `statuses`: write | czyta HEAD PR przez API, zapisuje `pending` na tym SHA |
| to samo | `scan` | `contents`: read | pobiera historię PR, waliduje konfigurację, skanuje zakres od bazy do HEAD, kontrola ujemna; nie zapisuje statusów |
| to samo | `report` | `contents`: read; `pull-requests`: read; `statuses`: write | po `start` i `scan` (zawsze): ponowny odczyt HEAD i zapis `success` albo `failure` |
| `push` na `main` | `reconcile` | `contents`: read; `pull-requests`: read; `statuses`: write | reconciler statusów otwartych PR |
| `push` na `main`, `workflow_dispatch`, `schedule` (sobota) | `scan-all` | `contents`: read | skan całej historii (`--all`) |

Poziom workflow ma `permissions: {}`, wartości ze zdarzenia idą przez `env`, akcje są na pełnym SHA, `persist-credentials: false`, `runs-on: ubuntu-24.04`. Przebiegi są anulowane tylko dla PR (anulowany skan `push` zostawiłby lukę).

### Granica zaufania

Zasada: kontrola, która ma powstrzymać zmianę, nie może być wykonywana z kodu tej zmiany. Dlatego skan PR biegnie na `pull_request_target`: workflow, skrypty, `.gitleaks.toml` i `.gitleaksignore` pochodzą z domyślnej gałęzi (SHA bazy), a HEAD PR jest wyłącznie danymi. `actions/checkout` pobiera domyślną gałąź bez `ref:`, a historia PR trafia do lokalnego repozytorium przez `git fetch origin +refs/pull/<numer>/head` (numer przez `env`; pobrany HEAD musi równać się SHA zapisanemu przez `start`) i jest skanowana jako zakres od SHA bazy do HEAD. Nic z HEAD PR nie jest wykonywane ani czytane jako konfiguracja. Domyślna ochrona `actions/checkout` v7 blokuje tylko bezpośredni checkout głowy PR z forka; pobranie refu przez `git fetch` nie jest nią objęte, więc ta granica to świadoma decyzja projektowa, pilnowana testem kontraktu (zakaz `allow-unsafe-pr-checkout`, `ref:` i `repository:` w `checkout` oraz wykonywania czegokolwiek z pobranej historii).

Skutek: PR usuwający krok skanu, zmieniający workflow albo dopisujący wyjątek w `.gitleaks.toml` czy `.gitleaksignore` nie zmienia skanu tego PR. Nowa konfiguracja obowiązuje po scaleniu, a jej zmiana jest zmianą plików bramek (`review_gate.protected_paths`, werdykt z linią „Zmiana bramki: zaakceptowana”). Skan PR obejmuje tylko commity nowe względem bazy, więc odcisk w `.gitleaksignore` (dotyczy commitu już w historii domyślnej gałęzi) dopisuje się w osobnym PR i działa na skanie `--all`. Fałszywy alarm w nowym commicie PR naprawia się w tym commicie, a wyjątek ścieżkowy wymaga dwóch PR (świadomy koszt).

### Status na HEAD PR

Wymagany w rulesecie jest jawny commit status o kontekście `secret-scan-head` (nie nazwa zadania), zapisany przez wspólny moduł `commit_status.js` na SHA HEAD odczytany przez API w czasie biegu, nie z danych zdarzenia. Joby workflow mają inne nazwy niż kontekst (status i check o tej samej nazwie musiałyby przejść oba, [dokumentacja](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)); natywne checki `start`, `scan`, `report` są informacyjne i nigdy niewymagane. Mapowanie: `success` wyłącznie przy wyniku `scan` `success`, `failure` przy wyniku `failure`; anulowany albo pominięty `scan` zostawia `pending` (scalenie zablokowane), bo natywny check `skipped` liczyłby się GitHubowi jako zaliczony. Przed zapisem wyniku `report` czyta HEAD jeszcze raz: gdy się zmienił, nic nie zapisuje (nowy commit ma własny bieg). Opis statusu zawiera skróty SHA bazy i skanowanego HEAD.

### Zmiana `main` i granica gwarancji

Po `push` na domyślną gałąź job `reconcile` ma dwa kroki: (1) `pending` na HEAD każdego otwartego PR do tej gałęzi, przed jakimkolwiek przeliczeniem; (2) ponowny skan pary (HEAD PR, nowa baza) i zapis wyniku z SHA bazy w opisie, dla najwyżej 25 PR, reszta zostaje `pending` z komunikatem w podsumowaniu przebiegu. Błąd odczytu lub zapisu to `pending` albo `failure`, nigdy `success`; HEAD zmieniony w międzyczasie albo baza przesunięta w trakcie biegu to brak zapisu. Skan `--all` całego `main` na każdym `push` wykrywa po fakcie sekret, który wszedł w oknie.

**Granica gwarancji: proces nie jest atomowy.** Ustawienie rulesetu „wymagaj aktualnej gałęzi” (`strict`) nie jest ani wymagane, ani ustawiane przez ten workflow: zmuszałoby każdy PR do aktualizacji po każdym scaleniu. Przy `strict` wyłączonym wcześniejszy `success` na tym samym HEAD pozwala scalić PR w oknie między zmianą bazy a krokiem (1); SHA bazy w opisie statusu nie jest przez GitHub egzekwowany. To samo ryzyko okna co przy kontroli rozjazdu, z dodatkowym wykryciem po fakcie. Długość okna mierzy pilot.

### Konfiguracja lokalna i jej walidacja

Poza manifestem konsument może mieć `.gitleaks.toml` (opcjonalny) i `.gitleaksignore`. `validate-config.js` czyta je z domyślnej gałęzi i działa jak lista dozwolonych konstrukcji: wszystko inne to kod 2 i skan się nie zaczyna.

- `.gitleaks.toml`: zwykły plik (nie katalog, nie dowiązanie), z `[extend]` i `useDefault = true` (bez tego konfiguracja cicho wyłącza reguły domyślne). Dozwolone bloki `[[allowlists]]`, a w nich wyłącznie `description`, `paths` i `commits`; każdy blok musi mieć co najmniej jeden wpis w `paths` albo `commits` (sam `description` to błąd, kod 2). Wpis `paths` to dokładna ścieżka pliku w postaci `'^ścieżka\.rozszerzenie$'` (cudzysłów pojedynczy, ścieżka z liter, cyfr, `_`, `-`, `/` i `\.`; gitleaks traktuje `paths` jako wyrażenia regularne dopasowywane bez zakotwiczenia, więc kotwice są wymagane). Wpis `commits` to pełne SHA. Każdy wpis stoi w osobnej linii, a linia bezpośrednio przed nim to komentarz uzasadnienia. Zakazane: `regexes`, `stopwords`, `condition`, `targetRules`, `[[rules]]`, `[allowlist]` i wszystko inne.
- `.gitleaksignore`: zwykły plik; każda linia to komentarz, pusta albo odcisk `pełne-SHA:plik:reguła:numer`, a linia bezpośrednio przed odciskiem to komentarz uzasadnienia. Odcisk bez SHA commitu jest odrzucany (obejmowałby każdy commit).
- Walidator jest minimalnym skanerem linii, nie parserem TOML (Node nie ma wbudowanego modułu TOML, a zależności są zakazane).

Konsument dopisuje `.github/workflows/secret-scan.yml`, `.gitleaks.toml` i `.gitleaksignore` do `review_gate.protected_paths` swojego pliku parametrów; nowych pól parametrów nie ma.

### Znane ograniczenia (świadome, ze zgłoszeniami)

- Pierwszy przebieg (`gitleaks git`) nie widzi dwóch rodzajów plików: plików, które Git uznaje za binarne (UTF-16 z BOM, bajt NUL), oraz ścieżek wyłączonych przez domyślną konfigurację gitleaksa (m.in. `node_modules/`, `*.svg`, `go.sum`, pliki blokad, `vendor/`). Dlatego `scan.sh` robi drugi przebieg po każdym dodanym albo zmienionym pliku w zakresie, na `gitleaks stdin`, który nie zna ścieżki: plik idzie w całości po usunięciu bajtów NUL (reguły wielolinijkowe, np. klucz prywatny z BEGIN i END, widzą komplet linii także przy częściowej zmianie), a w pliku tekstowym zmienionym liczy się tylko trafienie, którego zakres linii obejmuje dodaną linię (stary sekret w niezmienionych liniach nie daje trafienia; numery linii zgadzają się z plikiem). Obecność bajtu NUL sprawdza porównanie plików (`cmp`), nie podstawienie polecenia, bo Bash gubi NUL w `$(...)`. Wyjątki zaufanej konfiguracji działają tak samo w obu przebiegach: wpisy `paths` i `commits` pomijają dany plik albo commit w całości (tak je definiuje konfiguracja), a odcisk z `.gitleaksignore` wycisza tylko to jedno trafienie (reguła i numer linii), nie cały plik. Treść pliku jest brana po identyfikatorach obiektów (lista `git diff --raw -z`, rodzaje zmian A, M i T), nie po ścieżce: nazwa pliku z wzorcem pathspec, tabulacją, nową linią lub ukośnikiem wstecznym ani atrybuty z PR niczego nie ukryją; baza PR, której nie ma w repozytorium, to kod 2. Koszt: jedno wywołanie gitleaksa na plik; wyjątki `paths` i `commits` są liczone po stronie `scan.sh`, a odciski przekazuje gitleaksowi w tymczasowym pliku w postaci `:reguła:numer`. Komentarz `gitleaks:allow` w linii jest ignorowany (`--ignore-gitleaks-allow`), a kontrola ujemna sprawdza, że tak jest.
- Gałąź PR ze scaleniem `main`, która ma wyjątek w `.gitleaksignore`, może dać fałszywy `failure`; obejście to rebase (zgłoszenie #39).
- Komunikaty commitów, autorzy i tagi nie są skanowane (zgłoszenie #40).
- Wyjątek `paths` wyłącza plik na stałe, a pusty komentarz spełnia wymóg uzasadnienia (zgłoszenie #41).
- Brak typu `edited`: status zostaje po zmianie gałęzi docelowej PR (zgłoszenie #42).
- Opóźnienie `refs/pull/N/head` względem API daje `failure` do nowego commita (zgłoszenie #43).

### Kontrola ujemna

Po skanie `scan.sh` skanuje katalog ze sztucznym tokenem z `--exit-code 42` i tą samą konfiguracją, która skanuje. Gitleaks zwraca kod 1 zarówno przy wykryciu, jak i przy błędzie, więc czerwone jest wszystko poza dokładnie 42. Kody skryptu: 0 czysto, 1 wykryto sekret, 2 błąd działania (nigdy „czysto”).

### Co log zawiera

Wartości trafień są zredagowane (`--redact`, bez `--verbose`), ale tekstowy raport gitleaksa drukuje autora, adres e-mail i datę commitu trafienia. W repozytorium publicznym to dane już publiczne w historii; w prywatnym log jest widoczny dla osób z dostępem do przebiegów. SARIF nie jest generowany (wgrywanie do code scanning wymaga w repozytoriach prywatnych Advanced Security, a artefakt w publicznym jest publiczny); decyzja po wydaniu `v1.0.0`.

### Harmonogram

Bieg tygodniowy `--all` (sobota) działa, dopóki repozytorium ma aktywność: harmonogramy w repozytoriach publicznych wyłączają się po 60 dniach bez aktywności ([dokumentacja](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)). Głównym zabezpieczeniem historii jest skan `--all` na każdym `push` do `main`; harmonogram jest uzupełnieniem.

### Repozytoria publiczne

GitHub domyślnie blokuje zdarzenie `pull_request_target` w repozytoriach publicznych, o ile nie dopuszcza go polityka Actions; blokada jest egzekwowana od 2026-12-02 ([dokumentacja](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target), [ogłoszenie](https://github.blog/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/)). Repozytoriów prywatnych i wewnętrznych ta domyślna blokada nie dotyczy. Dotyczy to `secret-scan.yml` i `standard-drift.yml`. W tym repozytorium przed utworzeniem polityki przebiegi `standard-drift.yml` dla PR kończyły się `startup_failure`: bez joba i bez statusu na HEAD (zgłoszenie #47).

To repozytorium ma własną, aktywną politykę zawężoną do plików `.github/workflows/standard-drift.yml` i `.github/workflows/secret-scan.yml`, z dozwolonymi zdarzeniami `pull_request_target`, `push`, `schedule` i `workflow_dispatch` (Settings, Actions, Policies; odczyt przez [REST](https://docs.github.com/en/rest/actions/policies): lista `GET repos/{owner}/{repo}/actions/policies`, a pliki i zdarzenia dopiero `GET repos/{owner}/{repo}/actions/policies/{policy_id}`). Reguła zdarzeń to [lista dozwolonych](https://docs.github.com/en/actions/concepts/about-actions-policies), więc musi wymieniać wszystkie zdarzenia obu plików, nie tylko `pull_request_target`.

Publiczne repozytorium, które przejmuje te workflow, potrzebuje własnej polityki (w repozytorium, organizacji albo enterprise). Polityka jest ustawieniem, nie plikiem: nie przychodzi razem z kopią wzorca, a jej utworzenie to osobna operacja właściciela.

### Kolejność adopcji (konsument; jeden PR nie wystarcza)

1. Warunek wstępny: zaufana bramka przeglądu jest scalona, aktywna i wymagana w rulesecie konsumenta, a trzy pliki z sekcji o konfiguracji są w `review_gate.protected_paths`. Dopóki tego nie ma, nowy skan nie jest uznawany za wystarczający.
2. PR 1 dodaje pliki wzorca (kopia wydania) i NIE usuwa dotychczasowego skanu. Sam PR 1 nie ma jeszcze zaufanego skanu (workflow z bazy go nie zawiera), więc chronią go: dotychczasowy skan, niezależny audyt zmiany plików i `standard_sync check` (suma `exact`).
3. Po scaleniu: ręczne uruchomienie `workflow_dispatch` z domyślnej gałęzi (`--all`), wynik zielony odnotowany w PR.
4. Pilot na prawdziwych zdarzeniach PR w repozytorium próbnym (czerwony PR, nowy SHA zielony, anulowanie i pominięcie bez fałszywego sukcesu, odmowa scalenia przy czerwonym i oczekującym kontekście, zmiana `main` w trzech fazach) i jawne GO/NO-GO. Do tego czasu `secret-scan-head` nie jest wymaganą kontrolą u żadnego konsumenta. Po GO właściciel w odrębnej operacji (poza scaleniem PR) dodaje kontekst `secret-scan-head` do wymaganych kontroli rulesetu i zastępuje w nim dotychczasowy wymagany `secret-scan`.
5. PR 2 usuwa dotychczasowy skan (np. job w `ci.yml`) i przestawia wymaganą kontrolę; w PR zapisana jest data i nazwa wymaganego kontekstu.

W tym repozytorium job `secret-scan` w `ci.yml` zostaje do spełnienia kroków 3-4; jego usunięcie to osobny, późniejszy PR.

### Źródła wzorca

Porównano pięć wersji skanu: trzy osobne workflow w prywatnych repozytoriach organizacji, job w publicznym `CityCouriers/pc` i jego kopię w tym repozytorium. Baza: job z `pc` w commicie `2538247b1eb428f151db4c264ca751cad4de6f89`. Bierzemy: gitleaks 8.30.1 z sumą SHA-256, akcje na SHA, `persist-credentials: false`, uprawnienia na jobach, zakresy PR i `--all`, `--redact`, kontrolę ujemną; z wersji prywatnych: plik odcisków `.gitleaksignore` i obowiązkowe `useDefault`. Nie bierzemy: zakresu `poprzedni..bieżący` na `push` (kruchy na nowej gałęzi i po force-push), `cancel-in-progress` dla `push`, typu `edited`, `ubuntu-latest`, akcji na tagach i [gitleaks-action](https://github.com/gitleaks/gitleaks-action) (licencja dla organizacji). Zasady `pull_request_target`: [dokumentacja](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target) i [GitHub Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests). Natywny skan sekretów GitHuba jest uzupełnieniem, nie zamiennikiem.

## Zaufanie do kodu bramek

- `review-gate` i `standard-drift` biegną na `pull_request_target` z kodem z domyślnej gałęzi. HEAD PR jest wyłącznie danymi, nigdy nie jest wykonywany.
- Zaufane wartości `standard.version`, `standard.sha` i ścieżkę manifestu weryfikator czyta z pliku parametrów na domyślnej gałęzi (SHA bazy PR), nie z HEAD PR.
- Aktualizacja wzorca to osobna operacja: nowy SHA obowiązuje dla PR tylko wtedy, gdy jest commitem tagu wydania tego repozytorium nowszego niż wersja bazy, a werdykt audytu zawiera linię `Wzorzec: <wersja> <pełny SHA>`.
- Podpis z dopiskiem roli jest ważny tylko w ostatniej niepustej linii, a strona musi zgadzać się z aplikacją, przez którą powstał komentarz. To protokół, nie dowód kryptograficzny: wszystko idzie z jednego konta.

## Runnery

Każdy workflow wyzwalany przez `pull_request` albo `pull_request_target` ma `runs-on` jako literalną etykietę runnera GitHub-hosted. Własne runnery mają być niedostępne dla kodu PR (wymóg wobec ustawień organizacji, którego to repozytorium samo nie weryfikuje); wolno je wskazać tylko w workflow wyzwalanych zdarzeniami z kodem z domyślnej gałęzi. Kontrola polityki w repozytorium jest warstwą dodatkową; barierą prewencyjną są ustawienia grup runnerów w organizacji ([Secure use](https://docs.github.com/en/actions/reference/security/secure-use)).

## Adopcja (po wydaniu `v1.0.0`)

1. Skopiuj wydanie: raz pobierz ręcznie `.github/standard/standard_sync.js` i `.github/standard/common/params.js` z wydania po pełnym SHA commita (sprawdź sumy z `manifest.json`), a potem uruchom `node .github/standard/standard_sync.js apply --version v1.0.0`; skrypt zastąpi te pliki zweryfikowanymi.
2. Uzupełnij `.github/repo-standard.json` (daty aktywacji, listy jobów strażnika, dodatkowe ścieżki bramki przeglądu, `drift.strict`).
3. Dopisz do ochrony domyślnej gałęzi wymagane kontrole `quality-gate`, `review-gate` i `secret-scan`. Kontrolę `standard-drift` dopisujesz jako wymaganą dopiero po wynikach pilota i na osobną decyzję właściciela; do tego czasu jest informacyjna.
4. Włącz `standard-drift.yml` i sprawdź, że kontrola jest zielona na czystej kopii.
5. Dodaj do konsumenta `.gitattributes` z wpisem `* text=auto eol=lf` (jak tutaj); bez niego checkout z końcami CRLF na Windows zepsuje sumy `exact`.

Adopcję wykonuje jedna sesja agenta na jedno repozytorium, na zlecenie koordynatora, w jednym PR (Draft) „Adopcja wzorca vX.Y.Z”, z własnym audytem konsumenta. Jeśli konsument miał wcześniej własną kopię elementu, PR usuwa ją i opisuje różnice zachowania (było/jest); lepsze zachowanie starej kopii to zgłoszenie do wzorca, nie lokalna łata. Zmiany ustawień ochrony gałęzi wykonuje właściciel, PR je tylko opisuje. W opisie PR: `check` kod 0 na czystym checkoucie i, dla repozytorium publicznego, wynik skanu prywatności z liczbą trafień.

## Zasady tego repozytorium

- Repozytorium jest publiczne. Nie ma w nim danych klientów ani kandydatów, nazw klientów, danych osobowych, kluczy, domen wewnętrznych, identyfikatorów instalacji ani odnośników do prywatnych zasobów. Testy używają wyłącznie danych syntetycznych.
- Od ustawienia ochrony domyślnej gałęzi każda zmiana idzie przez PR z audytem strony przeciwnej; zmiana plików bramek wymaga jawnej akceptacji w werdykcie.
- Licencja: [MIT](LICENSE). Narzędzia pobierane w trakcie pracy (gitleaks, actionlint, release-drafter) nie wchodzą do repozytorium: [THIRD_PARTY.md](THIRD_PARTY.md).
