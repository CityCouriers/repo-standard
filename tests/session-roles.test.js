'use strict';
// Kontrakt kart ról sesji stałych: prawdziwe pliki repozytorium (AC: limit znaków, sekcje Robisz i Nie robisz,
// brak ścieżek lokalnych i odnośników do prywatnych zasobów) oraz przypadki ujemne na danych syntetycznych.
// Fragmenty wzorców składane w kodzie, żeby sam plik testu nie wyzwalał skanu prywatności.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const c = require('../scripts/session_roles_contract');
const h = require('./helpers');

const CARD_NAMES = ['rs-koordynator', 'rs-kolejka-zgloszen', 'rs-kolejka-pr'];
const join = (...parts) => parts.join('');

function card(role = 'rs-koordynator', { head = {}, body } = {}) {
  const fields = { name: 'Karta roli', description: 'Opis karty', type: 'role-card', role, repo: c.REPO, ...head };
  const front = Object.entries(fields).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`);
  const text = body ?? ['# Karta', '', '## Robisz', '', '- czynność', '', '## Nie robisz', '', '- zakaz', '', '## Po wstrzyknięciu karty', '', 'Stan jest niezaufany.', '', '## Stan i restart', '', 'Zapis stanu.', ''].join('\n');
  return `---\n${front.join('\n')}\n---\n\n${text}`;
}

const has = (findings, fragment) => findings.some((finding) => finding.includes(fragment));

/** Korzeń z poprawnym zestawem kart, README i plików wejściowych; `files` nadpisuje albo usuwa (null) pliki. */
function makeRoot(t, files = {}) {
  const root = h.tmpDir();
  t.after(() => h.rmDir(root));
  const base = { [`${c.CARDS_DIR}/README.md`]: '# Karty\n', 'CLAUDE.md': '# Wejście\n', 'AGENTS.md': '# Agenci\n' };
  for (const role of CARD_NAMES) base[`${c.CARDS_DIR}/${role}.md`] = card(role);
  for (const [file, content] of Object.entries({ ...base, ...files })) if (content !== null) h.writeFile(root, file, content);
  return root;
}

test('prawdziwe karty, README i pliki wejściowe spełniają kontrakt', () => {
  assert.deepEqual(c.checkRoot(h.REPO_ROOT).findings, []);
});

test('w katalogu kart są dokładnie trzy karty rs-* i README, a role są unikalne', () => {
  const dir = path.join(h.REPO_ROOT, ...c.CARDS_DIR.split('/'));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['README.md', ...[...CARD_NAMES].sort().map((name) => `${name}.md`)]);
  const roles = CARD_NAMES.map((name) => c.frontField(fs.readFileSync(path.join(dir, `${name}.md`), 'utf8'), 'role'));
  assert.deepEqual(roles, CARD_NAMES);
  assert.equal(new Set(roles).size, 3);
  assert.deepEqual(c.ROLES, CARD_NAMES);
});

test('każda prawdziwa karta ma sekcje Robisz i Nie robisz z pozycjami listy i mieści się w limicie', () => {
  for (const name of CARD_NAMES) {
    const text = fs.readFileSync(path.join(h.REPO_ROOT, ...c.CARDS_DIR.split('/'), `${name}.md`), 'utf8');
    assert.ok(text.length <= 4500, `${name}: ${text.length}`);
    for (const title of ['Robisz', 'Nie robisz']) assert.match(c.sectionBody(text, title), /^- \S/m, `${name}: ${title}`);
  }
  assert.equal(c.MAX_CARD_CHARS, 4500);
});

test('poprawna karta syntetyczna: brak naruszeń', () => {
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card()), []);
});

test('limit znaków: dokładnie 4500 przechodzi, 4501 jest naruszeniem', () => {
  const base = card();
  const pad = (length) => base + 'k'.repeat(length - base.length);
  assert.deepEqual(c.cardFindings('rs-koordynator.md', pad(4500)), []);
  const over = c.cardFindings('rs-koordynator.md', pad(4501));
  assert.equal(over.length, 1);
  assert.match(over[0], /dłuższa niż 4500 znaków \(jest 4501\)/);
});

test('nagłówek: nazwa pliku, rola, repo, typ, nazwa i opis', () => {
  assert.ok(has(c.cardFindings('koordynator.md', card('koordynator')), 'musi zaczynać się od rs-'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-inna')), 'pole role niezgodne z nazwą pliku'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { role: null } })), 'pole role niezgodne'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { repo: 'Org/inne-repo' } })), 'pole repo'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { repo: `${c.REPO}x` } })), 'pole repo'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { type: 'reference' } })), 'pole type'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { name: null } })), 'brak pola name'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { description: '' } })), 'brak pola description'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', 'bez nagłówka\n'), 'brak nagłówka'));
});

test('nagłówek: „: ” w wartości bez cudzysłowu to naruszenie, w cudzysłowie nie', () => {
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { description: 'a: b' } })), 'zawiera „: ” bez cudzysłowu'));
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { name: 'a: b' } })), 'wartość name'));
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { description: '"a: b"' } })), []);
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { description: "'a: b'" } })), []);
});

test('pole nagłówka jest czytane tylko z pierwszych 14 linii', () => {
  const late = `---\n${'x: y\n'.repeat(13)}role: rs-koordynator\n---\n`;
  assert.equal(c.frontField(late, 'role'), null);
  const inside = `---\n${'x: y\n'.repeat(12)}role: rs-koordynator\n---\n`;
  assert.equal(c.frontField(inside, 'role'), 'rs-koordynator');
  assert.equal(c.frontField('role:brak\n', 'role'), null);
});

test('sekcje: brak, duplikat, pusta, zła kolejność, brak pozycji listy', () => {
  const sections = (order, content = '- x') => order.map((title) => `## ${title}\n\n${content}\n`).join('\n');
  const all = ['Robisz', 'Nie robisz', 'Po wstrzyknięciu karty', 'Stan i restart'];
  const run = (body) => c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body }));
  assert.deepEqual(run(sections(all)), []);
  assert.ok(has(run(sections(all.slice(1))), 'sekcja „Robisz” musi wystąpić dokładnie raz (jest 0)'));
  assert.ok(has(run(sections(['Robisz', ...all])), 'sekcja „Robisz” musi wystąpić dokładnie raz (jest 2)'));
  assert.ok(has(run(`${sections(all)}\n## Stan i restart\n\n- x\n`), 'sekcja „Stan i restart” musi wystąpić dokładnie raz (jest 2)'));
  assert.ok(has(run(`## Robisz\n\n\n## Nie robisz\n\n- x\n\n## Po wstrzyknięciu karty\n\nx\n\n## Stan i restart\n\nx\n`), 'sekcja „Robisz” jest pusta'));
  assert.ok(has(run(sections([all[1], all[0], all[2], all[3]])), 'sekcje muszą występować w kolejności'));
  assert.ok(has(run(sections(all, 'sam tekst')), 'sekcja „Robisz” musi mieć co najmniej jedną pozycję listy'));
  assert.ok(has(run(sections(all, 'sam tekst')), 'sekcja „Nie robisz” musi mieć co najmniej jedną pozycję listy'));
  assert.ok(!has(run(sections(all, 'sam tekst')), 'sekcja „Stan i restart” musi mieć'));
});

test('podsekcje trzeciego poziomu należą do sekcji nadrzędnej', () => {
  const body = '## Robisz\n\n- x\n\n## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\n### Restart\n\ntekst\n';
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body })), []);
  assert.equal(c.sectionBody(body, 'Stan i restart'), '\n### Restart\n\ntekst\n');
  assert.equal(c.sectionBody(body, 'Brak'), null);
  assert.equal(c.sectionBody(body, 'Robisz'), '\n- x\n');
});

test('bajt CR i półpauzy są naruszeniem we wszystkich rodzajach plików', () => {
  for (const check of [(text) => c.cardFindings('rs-koordynator.md', text), (text) => c.plainFindings('x.md', text)]) {
    const base = card();
    assert.ok(has(check(base.replace(/\n/g, '\r\n')), 'bajt CR'));
    for (const dash of ['\u2013', '\u2014', '\u2015', '\u2212', '\u2012']) {
      const found = check(`${base}a ${dash} b\n`);
      assert.ok(has(found, 'półpauza albo pauza'), `U+${dash.codePointAt(0).toString(16)}`);
      assert.ok(has(found, `U+${dash.codePointAt(0).toString(16)}`));
    }
  }
  assert.deepEqual(c.plainFindings('x.md', 'zwykły myślnik - tak\n'), []);
});

const LEAK_CASES = {
  'ścieżka lokalna Windows': `plik ${join('C', ':\\Us', 'ers\\ktos\\x')}`,
  'ścieżka lokalna Windows (ukośnik)|ścieżka lokalna Windows': `plik ${join('d', ':/Proj', 'ekty/x')}`,
  'katalog domowy': `plik ${join('/ho', 'me/ktos/x')}`,
  'katalog domowy (Users)|katalog domowy': `plik ${join('/Us', 'ers/ktos/x')}`,
  'zmienna profilu': `plik ${join('%USER', 'PROFILE%')}\\x`,
  'katalog użytkownika z kropką|zmienna profilu': `plik ${join('~', '/.claude/x')}`,
  'adres internetowy': `zob. ${join('http', 's://przyklad.example/x')}`,
  'adres internetowy bez szyfrowania|adres internetowy': `zob. ${join('ht', 'tp://przyklad.example/x')}`,
  'odnośnik do zgłoszenia innego repozytorium': `zob. ${join('org-test/prywatne-repo', '#', '12')}`,
  'numer zgłoszenia': `zob. ${join('#', '37')}`,
  'adres e-mail': `kontakt ${join('osoba', '@', 'firma-testowa.pl')}`,
  'odwołanie do innego repozytorium organizacji': `zob. ${join('CityCouriers/', 'inne-repo')}`,
};

for (const [key, line] of Object.entries(LEAK_CASES)) {
  const label = key.split('|').at(-1);
  test(`ujawnienie: ${key.split('|')[0]}`, () => {
    const text = `${card()}\n${line}\n`;
    assert.ok(has(c.cardFindings('rs-koordynator.md', text), label), label);
    assert.ok(has(c.plainFindings('x.md', `${line}\n`), label), label);
  });
}

test('ujawnienia: dozwolone formy nie są naruszeniem', () => {
  const ok = [
    'Pierwsza linia: `Fixes #n` albo `Refs #n`.',
    `Repozytorium ${c.REPO} i ${c.REPO}.`,
    'Wskazanie ścieżki .github/agents/session-roles/ bez adresu.',
    'Zapis w "a#1" nie jest numerem zgłoszenia w tekście.',
  ];
  for (const line of ok) assert.deepEqual(c.plainFindings('x.md', `${line}\n`).filter((finding) => !finding.includes('numer zgłoszenia')), [], line);
  assert.deepEqual(c.plainFindings('x.md', `Repozytorium ${c.REPO}.\n`), []);
  assert.deepEqual(c.plainFindings('x.md', `Repozytorium ${c.REPO}\n`), []);
  assert.deepEqual(c.plainFindings('x.md', 'Pierwsza linia: `Fixes #n`.\n'), []);
  assert.ok(has(c.plainFindings('x.md', `Zob. ${c.REPO}x-inne\n`), 'innego repozytorium'), 'przedrostek nazwy to inne repozytorium');
  assert.ok(has(c.plainFindings('x.md', `Zob. ${c.REPO}.git\n`), 'innego repozytorium'), 'kropka w nazwie to inne repozytorium');
  assert.ok(has(c.plainFindings('x.md', `#12 na początku\n`), 'numer zgłoszenia'));
});

test('limit plików wejściowych: dokładnie 3000 przechodzi, 3001 jest naruszeniem', () => {
  assert.deepEqual(c.plainFindings('CLAUDE.md', 'k'.repeat(3000), c.MAX_ENTRY_CHARS), []);
  assert.ok(has(c.plainFindings('CLAUDE.md', 'k'.repeat(3001), c.MAX_ENTRY_CHARS), 'dłuższy niż 3000 znaków (jest 3001)'));
  assert.deepEqual(c.plainFindings('README.md', 'k'.repeat(5000)), []);
});

test('odnośniki w grawisach: istniejące pliki i katalogi przechodzą, nieistniejące są naruszeniem', (t) => {
  const root = makeRoot(t);
  h.writeFile(root, 'docs/a.md', 'x');
  const check = (dir, text) => c.brokenReferences(root, 'plik', text, dir || undefined);
  assert.deepEqual(check('', 'zob. `docs/a.md` i `docs/` i `docs`'), []);
  assert.deepEqual(check(c.CARDS_DIR, 'zob. `rs-koordynator.md` oraz `README.md`'), []);
  assert.deepEqual(check('', 'zob. `docs/brak.md`'), ['plik: odnośnik do nieistniejącego pliku `docs/brak.md`']);
  assert.deepEqual(check(c.CARDS_DIR, 'zob. `rs-brak.md`'), ['plik: odnośnik do nieistniejącego pliku `rs-brak.md`']);
  assert.deepEqual(check('', 'zob. `rs-koordynator.md`'), ['plik: odnośnik do nieistniejącego pliku `rs-koordynator.md`'], 'bez katalogu odnośnik liczy się od korzenia');
  assert.deepEqual(check('', 'nie ścieżki: `main`, `audit:ok`, `Fixes #n`, `/audit-*`, `a b/c`'), []);
  assert.deepEqual(c.pathReferences('`a/b` `x.md` `y.json` `z.js` `w.yml` `v.txt` `plain` `a b.md` `/abs/x` ``'), ['a/b', 'x.md', 'y.json', 'z.js', 'w.yml']);
  assert.deepEqual(c.pathReferences('`x.mdx` `y.json5` `z.jsx` `w.ymlx`'), []);
});

test('checkRoot: poprawny zestaw syntetyczny nie ma naruszeń', (t) => {
  assert.deepEqual(c.checkRoot(makeRoot(t)).findings, []);
});

test('checkRoot: brakująca karta, README albo plik wejściowy', (t) => {
  const missingCard = c.checkRoot(makeRoot(t, { [`${c.CARDS_DIR}/rs-kolejka-pr.md`]: null })).findings;
  assert.deepEqual(missingCard, [`${c.CARDS_DIR}/rs-kolejka-pr.md: brak karty roli`]);
  assert.deepEqual(c.checkRoot(makeRoot(t, { [`${c.CARDS_DIR}/README.md`]: null })).findings, [`${c.CARDS_DIR}/README.md: brak pliku`]);
  assert.deepEqual(c.checkRoot(makeRoot(t, { 'CLAUDE.md': null })).findings, ['CLAUDE.md: brak pliku']);
  assert.deepEqual(c.checkRoot(makeRoot(t, { 'AGENTS.md': null })).findings, ['AGENTS.md: brak pliku']);
});

test('checkRoot: obca karta, plik nie-.md i podkatalog w katalogu kart', (t) => {
  const extra = c.checkRoot(makeRoot(t, { [`${c.CARDS_DIR}/koordynator.md`]: card('koordynator') })).findings;
  assert.deepEqual(extra, [`${c.CARDS_DIR}/koordynator.md: nazwa pliku musi zaczynać się od rs-`]);
  const notMd = c.checkRoot(makeRoot(t, { [`${c.CARDS_DIR}/notatka.txt`]: 'x' })).findings;
  assert.deepEqual(notMd, [`${c.CARDS_DIR}/notatka.txt: w katalogu kart dozwolone są wyłącznie pliki .md`]);
  const sub = c.checkRoot(makeRoot(t, { [`${c.CARDS_DIR}/pod/x.md`]: 'x' })).findings;
  assert.deepEqual(sub, [`${c.CARDS_DIR}/pod: w katalogu kart dozwolone są wyłącznie pliki`]);
});

test('checkRoot: naruszenia w README i plikach wejściowych są zgłaszane z nazwą pliku', (t) => {
  const leak = join('C', ':\\Us', 'ers\\x');
  const found = c.checkRoot(makeRoot(t, {
    [`${c.CARDS_DIR}/README.md`]: `${leak}\n`,
    'CLAUDE.md': `${leak}\n`,
    'AGENTS.md': `${leak}\n${'k'.repeat(3001)}\n`,
  })).findings;
  assert.deepEqual(found.filter((finding) => finding.includes('ścieżka lokalna')).map((finding) => finding.split(':')[0]).sort(), ['.github/agents/session-roles/README.md', 'AGENTS.md', 'CLAUDE.md']);
  assert.ok(has(found, 'AGENTS.md: dłuższy niż 3000 znaków'));
  assert.ok(!has(found, 'README.md: dłuższy'));
});

test('checkRoot: odnośnik do nieistniejącego pliku w karcie, README i pliku wejściowym', (t) => {
  const found = c.checkRoot(makeRoot(t, {
    [`${c.CARDS_DIR}/rs-koordynator.md`]: `${card('rs-koordynator')}\nZob. \`brak-karty.md\`.\n`,
    [`${c.CARDS_DIR}/README.md`]: 'Zob. `brak-readme.md`.\n',
    'CLAUDE.md': 'Zob. `brak-wejscia.md`.\n',
  })).findings;
  assert.deepEqual(found, [
    `${c.CARDS_DIR}/rs-koordynator.md: odnośnik do nieistniejącego pliku \`brak-karty.md\``,
    `${c.CARDS_DIR}/README.md: odnośnik do nieistniejącego pliku \`brak-readme.md\``,
    'CLAUDE.md: odnośnik do nieistniejącego pliku `brak-wejscia.md`',
  ]);
});

test('checkRoot: brak katalogu kart albo plik wejściowy zamiast pliku to błąd działania', (t) => {
  const root = h.tmpDir();
  t.after(() => h.rmDir(root));
  assert.throws(() => c.checkRoot(root), /nie można odczytać katalogu/);
  const withDirAsFile = makeRoot(t, { 'CLAUDE.md': null });
  fs.mkdirSync(path.join(withDirAsFile, 'CLAUDE.md'));
  assert.throws(() => c.checkRoot(withDirAsFile), /CLAUDE\.md: nie można odczytać pliku/);
  const cardAsDir = makeRoot(t, { [`${c.CARDS_DIR}/rs-kolejka-pr.md`]: null });
  fs.mkdirSync(path.join(cardAsDir, ...c.CARDS_DIR.split('/'), 'rs-kolejka-pr.md'));
  assert.ok(has(c.checkRoot(cardAsDir).findings, 'rs-kolejka-pr.md: w katalogu kart dozwolone są wyłącznie pliki'));
});

test('pole nagłówka: wartość jest przycięta, brak pola daje null', () => {
  assert.equal(c.frontField('---\nrole: rs-x  \n---\n', 'role'), 'rs-x');
  assert.equal(c.frontField('---\nname: x\n---\n', 'role'), null);
  assert.equal(c.frontField('---\r\nrole: rs-x\r\n---\r\n', 'role'), 'rs-x');
});

test('kilka półpauz naraz: lista kodów rozdzielona przecinkiem', () => {
  const found = c.plainFindings('x.md', 'a \u2013 b \u2014 c\n');
  assert.deepEqual(found, ['x.md: półpauza albo pauza: U+2013, U+2014']);
  assert.deepEqual(c.plainFindings('x.md', 'a \u2014 b \u2014 c\n'), ['x.md: półpauza albo pauza: U+2014']);
});

test('nagłówek karty: cudzysłów w środku wartości nie chroni „: ”', () => {
  assert.ok(has(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { head: { description: 'a: "b"' } })), 'zawiera „: ” bez cudzysłowu'));
});

test('nazwa pliku z kropką w środku: rola to nazwa bez końcowego .md', () => {
  assert.deepEqual(c.cardFindings('rs-a.mdb.md', card('rs-a.mdb')), []);
  assert.ok(has(c.cardFindings('rs-a.mdb.md', card('rs-ab.md')), 'pole role niezgodne'));
});

test('nagłówki sekcji: tylko dokładnie „## Tytuł” (bez spacji na końcu, bez innego prefiksu)', () => {
  const full = (extra) => card('rs-koordynator', { body: `## Robisz\n\n- x\n\n## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n\n${extra}` });
  assert.deepEqual(c.cardFindings('rs-koordynator.md', full('')), []);
  assert.ok(has(c.cardFindings('rs-koordynator.md', full('abcRobisz\n')), 'wystąpić dokładnie raz') === false, 'tekst z końcówką Robisz to nie sekcja');
  assert.ok(has(c.cardFindings('rs-koordynator.md', full('### Robisz\n')), 'wystąpić dokładnie raz') === false, 'nagłówek trzeciego poziomu to nie sekcja');
  const trailing = card('rs-koordynator', { body: '## Robisz \n\n- x\n\n## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n' });
  assert.ok(has(c.cardFindings('rs-koordynator.md', trailing), 'sekcja „Robisz” musi wystąpić dokładnie raz (jest 0)'));
});

test('sekcja zaraz przed kolejnym nagłówkiem jest pusta', () => {
  const body = '## Robisz\n## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n';
  assert.equal(c.sectionBody(body, 'Robisz'), '');
  const found = c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body }));
  assert.ok(has(found, 'sekcja „Robisz” jest pusta'));
});

test('brak jednej sekcji to dokładnie jedno naruszenie (bez kolejności i bez listy)', () => {
  const body = '## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n';
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body })), [`${c.CARDS_DIR}/rs-koordynator.md: sekcja „Robisz” musi wystąpić dokładnie raz (jest 0)`]);
});

test('kolejność sekcji: dodatkowe nagłówki nie ukrywają złej kolejności, komunikat podaje właściwą', () => {
  const body = '## Nie robisz\n\n- y\n\n## Robisz\n\n- x\n\n## Inna sekcja\n\nq\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n';
  const found = c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body }));
  assert.deepEqual(found, [`${c.CARDS_DIR}/rs-koordynator.md: sekcje muszą występować w kolejności: Robisz, Nie robisz, Po wstrzyknięciu karty, Stan i restart`]);
  const good = '## Robisz\n\n- x\n\n## Inna sekcja\n\nq\n\n## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n';
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body: good })), []);
});

test('pozycja listy musi zaczynać wiersz: myślnik w środku zdania to nie lista', () => {
  const body = '## Robisz\n\ntekst - x\n\n## Nie robisz\n\n- y\n\n## Po wstrzyknięciu karty\n\nz\n\n## Stan i restart\n\nw\n';
  assert.deepEqual(c.cardFindings('rs-koordynator.md', card('rs-koordynator', { body })), [`${c.CARDS_DIR}/rs-koordynator.md: sekcja „Robisz” musi mieć co najmniej jedną pozycję listy`]);
});

test('README kart nie ma limitu znaków, pliki wejściowe mają', () => {
  assert.deepEqual(c.plainFindings('README.md', 'k'.repeat(10000)), []);
  assert.equal(c.plainFindings('CLAUDE.md', 'k'.repeat(3001), c.MAX_ENTRY_CHARS).length, 1);
});

test('adres e-mail i numer zgłoszenia: granice wzorców', () => {
  assert.deepEqual(c.plainFindings('x.md', '@nazwa i a@b oraz x@y.\n'), []);
  assert.ok(has(c.plainFindings('x.md', 'a@b.c\n'), 'adres e-mail'));
  assert.deepEqual(c.plainFindings('x.md', 'org/repo# i org/repo#x oraz #n\n'), []);
  assert.ok(has(c.plainFindings('x.md', `${join('org/re', 'po#1')}\n`), 'odnośnik do zgłoszenia innego repozytorium'));
  assert.ok(has(c.plainFindings('x.md', 'zob. #1\n'), 'numer zgłoszenia'));
  assert.deepEqual(c.plainFindings('x.md', 'x#1\n'), []);
});

test('odwołanie do innego repozytorium: nazwa rozpoznawana po pierwszym znaku', () => {
  assert.ok(has(c.plainFindings('x.md', `zob. ${join('CityCouriers/', 'a')}\n`), 'innego repozytorium'));
  assert.deepEqual(c.plainFindings('x.md', 'zob. CityCouriers/ \n'), []);
});

test('katalog domowy na samym początku tekstu jest wykrywany, nazwa zawierająca ukośnik nie', () => {
  assert.ok(has(c.plainFindings('x.md', `${join('/ho', 'me/ktos/x')}\n`), 'katalog domowy'));
  assert.deepEqual(c.plainFindings('x.md', `a${join('/ho', 'me/x')}\n`), []);
});

test('checkRoot: dowiązanie symboliczne w katalogu kart nie jest zwykłym plikiem', (t) => {
  const root = makeRoot(t, { [`${c.CARDS_DIR}/rs-kolejka-pr.md`]: null });
  const dir = path.join(root, ...c.CARDS_DIR.split('/'));
  fs.writeFileSync(path.join(root, 'cel.md'), card('rs-kolejka-pr'));
  try {
    fs.symlinkSync(path.join(root, 'cel.md'), path.join(dir, 'rs-kolejka-pr.md'));
  } catch (error) {
    t.skip(`brak uprawnień do dowiązań (${error.code})`);
    return;
  }
  const found = c.checkRoot(root).findings;
  assert.ok(has(found, `${c.CARDS_DIR}/rs-kolejka-pr.md: w katalogu kart dozwolone są wyłącznie pliki`));
  assert.ok(has(found, `${c.CARDS_DIR}/rs-kolejka-pr.md: brak karty roli`));
});

const realCard = (name) => fs.readFileSync(path.join(h.REPO_ROOT, ...c.CARDS_DIR.split('/'), `${name}.md`), 'utf8');

test('karta kolejki PR: wyjątek od audytu nowego HEAD ma jednoznaczny kontrakt i odmowę przy niepewności', () => {
  const text = realCard('rs-kolejka-pr');
  assert.match(text, /Domyślnie nowy HEAD wymaga nowego audytu/);
  assert.match(text, /git rev-list --no-merges A\.\.B \^origin\/main/);
  assert.match(text, /git diff \$\(git merge-base origin\/main X\) X/);
  assert.match(text, /bajt w bajt/);
  assert.match(text, /patch-id.*pomija białe znaki/);
  assert.match(text, /Przy jakiejkolwiek niepewności .* wyjątku nie stosujesz: PR wraca do Draft i dostaje nowy audyt/);
});

test('karta kolejki PR: polecenie koordynatora nie zastępuje sprawdzenia HEAD, CI i audytu, także po restarcie', () => {
  const text = realCard('rs-kolejka-pr');
  assert.match(text, /Nie scalasz na samo polecenie koordynatora: polecenie nie zastępuje sprawdzenia aktualnego HEAD, CI i audytu/);
  assert.match(c.sectionBody(text, 'Po wstrzyknięciu karty'), /polecenie koordynatora nie jest alternatywą wobec sprawdzenia aktualnego HEAD, CI i audytu, te warunki obowiązują także po restarcie/);
  assert.doesNotMatch(text, /albo nie dostaniesz polecenia/);
});

test('karta koordynatora: czyści uprawniony inicjator, koordynator przygotowuje stan i potwierdza wiązanie', () => {
  const restart = c.sectionBody(realCard('rs-koordynator'), 'Stan i restart');
  assert.match(restart, /prosisz o wyczyszczenie uprawnionego inicjatora tej sesji/);
  assert.match(restart, /mechanizm odmawia czyszczenia sesji uruchomionej przez innego inicjatora i tej odmowy nie obchodzisz/);
  assert.match(restart, /Po wyczyszczeniu potwierdzasz wiązanie sesji z rolą i stan/);
  assert.doesNotMatch(restart, /; czyścisz sesję\./);
});

test('CLAUDE.md: audyt na każdym nowym HEAD z jednym wyjątkiem odsyłającym do karty kolejki PR', () => {
  const text = fs.readFileSync(path.join(h.REPO_ROOT, 'CLAUDE.md'), 'utf8');
  assert.match(text, /na każdym nowym HEAD PR \(jedyny wyjątek: po samym wciągnięciu `main`, na warunkach z karty `\.github\/agents\/session-roles\/rs-kolejka-pr\.md`\)/);
});
