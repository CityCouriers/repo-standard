# repo-standard: wejście dla sesji

To repozytorium jest publiczne. Wzorzec standardu dla repozytoriów CityCouriers; zasady: `README.md` (sekcje „Zasada nadrzędna repozytorium” i „Zasady tego repozytorium”). Nie wnoś tu danych firmy, klientów ani pracowników, odnośników do prywatnych zasobów ani ścieżek lokalnych.

## Role sesji

Trzy sesje stałe, po jednej na kartę w `.github/agents/session-roles/` (interfejs: `README.md` w tym katalogu):

- koordynator: `.github/agents/session-roles/rs-koordynator.md`
- kolejka zgłoszeń: `.github/agents/session-roles/rs-kolejka-zgloszen.md`
- kolejka PR: `.github/agents/session-roles/rs-kolejka-pr.md`

Sesja wykonawcza (jedno zgłoszenie, własna kopia robocza) startuje za słowem właściciela w sesji kolejki zgłoszeń i zaczyna od kroku 0 (aktualność zgłoszenia przy podjęciu).

## Granice i bramki

- Audyt strony przeciwnej na każdym nowym HEAD PR (jedyny wyjątek: po samym wciągnięciu `main`, na warunkach z karty `.github/agents/session-roles/rs-kolejka-pr.md`); linie `/audit-*` wpisuje wyłącznie GPT albo właściciel, etykiet `audit:*` nie ustawiasz ręcznie (`README.md`, sekcja „Bramka audytu zgłoszeń”).
- PR otwierasz jako Draft; pierwsza linia opisu `Fixes #n` albo `Refs #n` (`README.md`, sekcja „Szablon PR i powiązanie PR ze zgłoszeniem”, szablon `.github/PULL_REQUEST_TEMPLATE.md`).
- Ready i scalanie: wyłącznie kolejka PR. Zmiana plików bramek wymaga jawnej akceptacji w werdykcie.
- Testy: `node --test "tests/*.test.js"`; skan prywatności: `bash scripts/ci/privacy-scan.sh`.
- Bez półpauz i pauz (tylko „-”), poza nazwami podpisów.
