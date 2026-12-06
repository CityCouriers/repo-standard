'use strict';
// Walidacja lokalnej konfiguracji skanu sekretów: lista dozwolonych konstrukcji, wszystko inne to problem (kod 2).
// Dane wyłącznie syntetyczne.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./helpers');
const cfg = require('../.github/standard/secret-scan/validate-config');

const SHA = 'a'.repeat(40);
const BASE = '[extend]\nuseDefault = true\n';
const withAllowlist = (body) => `${BASE}\n[[allowlists]]\n${body}`;
const GOOD_TOML = withAllowlist(
  'description = "przyklady"\npaths = [\n  # przykladowy plik z udawanym kluczem\n  \'^docs/przyklad\\.md$\',\n]\ncommits = [\n  # stary commit z unieważnionym kluczem\n  \'' + SHA + '\',\n]\n',
);

const problemsOf = (text) => cfg.validateToml(text);
const hasProblem = (text, pattern) => problemsOf(text).some((problem) => pattern.test(problem));

test('toml: sam [extend] z useDefault jest poprawny, także z title, komentarzami, pustymi liniami i CRLF', () => {
  assert.deepEqual(problemsOf(BASE), []);
  assert.deepEqual(problemsOf('title = "x"\n# komentarz\n\n[extend]\nuseDefault = true\n'), []);
  assert.deepEqual(problemsOf("title = 'x'\n[extend]\nuseDefault = true\n"), []);
  assert.deepEqual(problemsOf('[extend]\r\nuseDefault = true\r\n'), []);
  assert.deepEqual(problemsOf(GOOD_TOML), []);
  assert.deepEqual(problemsOf(GOOD_TOML.replace(/\n/g, '\r\n')), []);
});

test('toml: brak [extend], brak useDefault, useDefault = false, pusty plik: problem', () => {
  assert.ok(hasProblem('', /wymagany blok \[extend\]/));
  assert.ok(hasProblem('[extend]\n', /wymagany blok \[extend\]/));
  assert.ok(hasProblem('[extend]\nuseDefault = false\n', /:2: niedozwolona konstrukcja/));
  assert.ok(hasProblem('useDefault = true\n', /:1: niedozwolona konstrukcja/));
  assert.ok(hasProblem('[extend]\nuseDefault = true\n[extend]\n', /:3: powtórzony blok/));
});

test('toml: w [extend] niedozwolone path, url i inne klucze', () => {
  assert.ok(hasProblem(`${BASE}path = "x.toml"\n`, /:3: niedozwolona konstrukcja/));
  assert.ok(hasProblem(`${BASE}url = "https://x"\n`, /:3: niedozwolona konstrukcja/));
});

test('toml: zakazane konstrukcje: regexes, stopwords, condition, targetRules, [[rules]], [allowlist], [allowlists]', () => {
  for (const body of ['regexes = [\'.*\']', 'stopwords = ["x"]', 'condition = "AND"', 'targetRules = ["a"]']) {
    assert.ok(hasProblem(withAllowlist(`${body}\n`), /:5: niedozwolona konstrukcja/), body);
  }
  for (const header of ['[[rules]]', '[allowlist]', '[allowlists]', '[extend.x]', '[[allowlists.x]]']) {
    assert.ok(hasProblem(`${BASE}${header}\n`, /:3: niedozwolona konstrukcja/), header);
  }
  assert.ok(hasProblem(`${BASE}id = "x"\n`, /:3: niedozwolona konstrukcja/));
});

test('toml: klucze allowlisty poza blokiem [[allowlists]] i description poza listą są odrzucone', () => {
  assert.ok(hasProblem(`${BASE}paths = [\n`, /:3: niedozwolona konstrukcja/));
  assert.ok(hasProblem(`${BASE}description = "x"\n`, /:3: niedozwolona konstrukcja/));
  assert.ok(hasProblem(withAllowlist('description = x\n'), /:5: niedozwolona konstrukcja/));
  assert.ok(hasProblem(withAllowlist('description = "a\\"b"\n'), /:5: niedozwolona konstrukcja/));
  assert.ok(hasProblem(withAllowlist('description = "a" # dopisek\n'), /:5: niedozwolona konstrukcja/));
  const entry = `commits = [\n  # uzasadnienie\n  '${SHA}',\n]\n`;
  assert.deepEqual(problemsOf(withAllowlist(`description = 'a"b'\n${entry}`)), []);
  assert.deepEqual(problemsOf(withAllowlist(`description = ""\n${entry}`)), []);
  assert.ok(hasProblem(`title = "a"\n${BASE}title = "b"\n`, /:4: niedozwolona konstrukcja/));
});

test('toml: dokładne ścieżki: kotwice, znaki, katalogi i segmenty', () => {
  const entry = (value) => withAllowlist(`paths = [\n  # uzasadnienie\n  '${value}',\n]\n`);
  for (const ok of ['^a$', '^a/b-c_d\\.txt$', '^dir/sub/file\\.min\\.js$', '^A9$']) assert.deepEqual(problemsOf(entry(ok)), [], ok);
  for (const bad of ['a', '^a', 'a$', '^a.b$', '^a.*$', '^a+$', '^a?$', '^a|b$', '^(a)$', '^[a]$', '^{a}$', '^a\\$', '^a\\/b$', '^$', '^ a$', '^a b$']) {
    assert.ok(hasProblem(entry(bad), /:7: oczekiwano dokładnej ścieżki/), bad);
  }
  assert.ok(hasProblem(entry('^/a$'), /:7: ścieżka musi wskazywać plik/));
  assert.ok(hasProblem(entry('^a/$'), /:7: ścieżka musi wskazywać plik/));
  assert.ok(hasProblem(entry('^a//b$'), /:7: niedozwolony segment/));
  assert.ok(hasProblem(entry('^a/\\.\\./b$'), /:7: niedozwolony segment/));
  assert.ok(hasProblem(entry('^a/\\./b$'), /:7: niedozwolony segment/));
  assert.ok(hasProblem(entry('^\\.\\.$'), /:7: niedozwolony segment/));
  assert.ok(hasProblem(withAllowlist(`paths = [\n  # uzasadnienie\n  "^a$",\n]\n`), /:7: oczekiwano dokładnej ścieżki/));
});

test('toml: commits to wyłącznie pełne SHA małymi literami w apostrofach', () => {
  const entry = (value) => withAllowlist(`commits = [\n  # uzasadnienie\n  ${value},\n]\n`);
  assert.deepEqual(problemsOf(entry(`'${SHA}'`)), []);
  for (const bad of [`'${'a'.repeat(39)}'`, `'${'a'.repeat(41)}'`, `'${'A'.repeat(40)}'`, `"${SHA}"`, `'${'g'.repeat(40)}'`, "'HEAD'"]) {
    assert.ok(hasProblem(entry(bad), /:7: oczekiwano pełnego SHA/), bad);
  }
  assert.deepEqual(problemsOf(withAllowlist(`commits = [\n  # uzasadnienie\n  '${SHA}'\n]\n`)), []);
});

test('toml: każdy wpis ma komentarz w bezpośrednio poprzedniej linii', () => {
  const missing = withAllowlist(`paths = [\n  '^a$',\n]\n`);
  assert.ok(hasProblem(missing, /:6: wpis bez komentarza/));
  const blank = withAllowlist(`paths = [\n  # uzasadnienie\n\n  '^a$',\n]\n`);
  assert.ok(hasProblem(blank, /:7: oczekiwano dokładnej ścieżki/), 'pusta linia w tablicy');
  assert.ok(hasProblem(blank, /:8: wpis bez komentarza/));
  const second = withAllowlist(`paths = [\n  # pierwszy\n  '^a$',\n  '^b$',\n]\n`);
  assert.ok(hasProblem(second, /:8: wpis bez komentarza/));
  assert.ok(!hasProblem(second, /:7:/));
  assert.ok(hasProblem(withAllowlist(`commits = [\n  '${SHA}',\n]\n`), /:6: wpis bez komentarza/));
  const header = withAllowlist(`# przed tablicą\npaths = [\n  '^a$',\n]\n`);
  assert.ok(hasProblem(header, /:7: wpis bez komentarza/), 'komentarz przed otwarciem tablicy nie liczy się');
});

test('toml: niedomknięta tablica, obca linia w tablicy i komentarz po wpisie', () => {
  assert.ok(hasProblem(withAllowlist('paths = [\n  # u\n  \'^a$\',\n'), /niedomknięta tablica/));
  assert.ok(hasProblem(withAllowlist('paths = [\n  # u\n  regexes = 1\n]\n'), /:7: oczekiwano dokładnej ścieżki/));
  assert.ok(hasProblem(withAllowlist('paths = [\n  # u\n  \'^a$\', # dopisek\n]\n'), /:7: oczekiwano dokładnej ścieżki/));
  assert.ok(hasProblem(withAllowlist('paths = ["^a$"]\n'), /:5: niedozwolona konstrukcja/));
  assert.deepEqual(problemsOf(withAllowlist("paths = [\n  # u\n  '^a$',\n  ]\n")), []);
  assert.ok(hasProblem(withAllowlist("paths = [\n  # u\n  '^a$',\n] \n"), /:8: wpis bez komentarza/));
});

test('toml: BOM, tabulator i wcięta nagłówek są odrzucone (fail-closed)', () => {
  assert.ok(hasProblem(`﻿${BASE}`, /:1: niedozwolona konstrukcja/));
  assert.ok(hasProblem(` [extend]\nuseDefault = true\n`, /:1: niedozwolona konstrukcja/));
  assert.ok(hasProblem('[extend]\n\tuseDefault = true\n', /:2: niedozwolona konstrukcja/));
});

test('toml: numery linii w komunikatach i nazwa pliku', () => {
  const problems = problemsOf(`${BASE}regexes = []\n`);
  assert.deepEqual(problems, ['.gitleaks.toml:3: niedozwolona konstrukcja']);
});

test('ignore: komentarz, pusta linia i odcisk z komentarzem są poprawne', () => {
  const fp = `${SHA}:src/a.js:generic-api-key:12`;
  assert.deepEqual(cfg.validateIgnore(''), []);
  assert.deepEqual(cfg.validateIgnore('# tylko komentarz\n\n'), []);
  assert.deepEqual(cfg.validateIgnore(`# uzasadnienie\n${fp}\n`), []);
  assert.deepEqual(cfg.validateIgnore(`# uzasadnienie\r\n${fp}\r\n`), []);
  assert.deepEqual(cfg.validateIgnore(`  # uzasadnienie\n${fp}\n`), []);
});

test('ignore: odcisk bez komentarza, po pustej linii i drugi odcisk po pierwszym: problem', () => {
  const fp = `${SHA}:src/a.js:generic-api-key:12`;
  assert.deepEqual(cfg.validateIgnore(`${fp}\n`), ['.gitleaksignore:1: odcisk bez komentarza uzasadnienia w poprzedniej linii']);
  assert.deepEqual(cfg.validateIgnore(`# u\n\n${fp}\n`), ['.gitleaksignore:3: odcisk bez komentarza uzasadnienia w poprzedniej linii']);
  assert.deepEqual(cfg.validateIgnore(`# u\n${fp}\n${fp}\n`), ['.gitleaksignore:3: odcisk bez komentarza uzasadnienia w poprzedniej linii']);
});

test('ignore: odcisk bez SHA commitu, z krótkim SHA, bez numeru, z innymi liniami: problem', () => {
  const bad = [
    'src/a.js:generic-api-key:12',
    `${'a'.repeat(39)}:src/a.js:generic-api-key:12`,
    `${'a'.repeat(41)}:src/a.js:generic-api-key:12`,
    `${'A'.repeat(40)}:src/a.js:generic-api-key:12`,
    `${SHA}:src/a.js:generic-api-key`,
    `${SHA}:src/a.js:generic-api-key:x`,
    `${SHA}:src/a.js:generic-api-key:`,
    `${SHA}::generic-api-key:1`,
    `${SHA}:src/a.js::1`,
    `${SHA}:src/a.js:generic-api-key:1:2`,
    `${SHA}:src/a b.js:generic-api-key:1`,
    `${SHA}:src/a.js:generic api:1`,
    `${SHA}:src/a.js:generic-api-key:1 `,
    'cokolwiek',
  ];
  for (const line of bad) {
    assert.deepEqual(cfg.validateIgnore(`# u\n${line}\n`), [`.gitleaksignore:2: oczekiwano odcisku pelne-sha:plik:regula:numer`], line);
  }
});

function withTree(files, run) {
  const dir = h.tmpDir('rs-secret-config-');
  try {
    for (const [name, content] of Object.entries(files)) h.writeFile(dir, name, content);
    return run(dir);
  } finally {
    h.rmDir(dir);
  }
}

test('katalog: brak obu plików jest poprawny', () => {
  withTree({ 'inny.txt': 'x' }, (dir) => assert.deepEqual(cfg.validateRoot(dir), []));
});

test('katalog: poprawne oba pliki; błędy z obu plików są zbierane', () => {
  withTree({ '.gitleaks.toml': GOOD_TOML, '.gitleaksignore': `# u\n${SHA}:a:r:1\n` }, (dir) => assert.deepEqual(cfg.validateRoot(dir), []));
  withTree({ '.gitleaks.toml': '[extend]\n', '.gitleaksignore': 'zle\n' }, (dir) => {
    const problems = cfg.validateRoot(dir);
    assert.equal(problems.length, 2);
    assert.match(problems[0], /^\.gitleaks\.toml: wymagany blok/);
    assert.match(problems[1], /^\.gitleaksignore:1: /);
  });
  withTree({ '.gitleaksignore': '# u\n' }, (dir) => {
    assert.deepEqual(cfg.validateRoot(dir), []);
  });
});

test('katalog: katalog w miejscu pliku to problem, plik pusty to brak useDefault', () => {
  withTree({ '.gitleaks.toml/x': 'x' }, (dir) => assert.deepEqual(cfg.validateRoot(dir), ['.gitleaks.toml: nie jest zwykłym plikiem']));
  withTree({ '.gitleaksignore/x': 'x' }, (dir) => assert.deepEqual(cfg.validateRoot(dir), ['.gitleaksignore: nie jest zwykłym plikiem']));
  withTree({ '.gitleaks.toml': '' }, (dir) => assert.match(cfg.validateRoot(dir)[0], /wymagany blok/));
});

test('katalog: dowiązanie w miejscu pliku to problem (gdy system pozwala je utworzyć)', (t) => {
  const dir = h.tmpDir('rs-secret-link-');
  try {
    h.writeFile(dir, 'cel.toml', BASE);
    try {
      fs.symlinkSync(path.join(dir, 'cel.toml'), path.join(dir, '.gitleaks.toml'));
    } catch {
      t.skip('system nie pozwala utworzyć dowiązania');
      return;
    }
    assert.deepEqual(cfg.validateRoot(dir), ['.gitleaks.toml: nie jest zwykłym plikiem']);
  } finally {
    h.rmDir(dir);
  }
});

test('katalog: błąd odczytu (lstat albo read) to problem z kodem błędu, brak pliku (ENOENT) nie', () => {
  const fail = (code) => Object.assign(new Error(code), { code });
  const fake = (lstat, read) => ({ lstatSync: lstat, readFileSync: read });
  const file = { isFile: () => true };
  assert.deepEqual(cfg.validateRoot('x', fake(() => { throw fail('EACCES'); }, () => '')), ['.gitleaks.toml: EACCES', '.gitleaksignore: EACCES']);
  assert.deepEqual(cfg.validateRoot('x', fake(() => { throw fail('ENOENT'); }, () => '')), []);
  assert.deepEqual(cfg.validateRoot('x', fake(() => file, () => { throw fail('EIO'); })), ['.gitleaks.toml: EIO', '.gitleaksignore: EIO']);
  const seen = [];
  cfg.validateRoot('kat', fake((p) => { seen.push(['lstat', p]); return file; }, (p, enc) => { seen.push(['read', p, enc]); return BASE; }));
  assert.deepEqual(seen, [
    ['lstat', path.join('kat', '.gitleaks.toml')], ['read', path.join('kat', '.gitleaks.toml'), 'utf8'],
    ['lstat', path.join('kat', '.gitleaksignore')], ['read', path.join('kat', '.gitleaksignore'), 'utf8'],
  ]);
});

test('main: kod 0 przy poprawnej konfiguracji, 2 przy błędnej i przy złym użyciu', () => {
  const lines = { log: [], error: [] };
  const out = { log: (line) => lines.log.push(line), error: (line) => lines.error.push(line) };
  withTree({ '.gitleaks.toml': BASE }, (dir) => assert.equal(cfg.main([dir], out), 0));
  assert.deepEqual(lines, { log: ['konfiguracja skanu sekretów poprawna'], error: [] });
  lines.log.length = 0;
  withTree({ '.gitleaks.toml': `${BASE}regexes = []\n` }, (dir) => assert.equal(cfg.main([dir], out), 2));
  assert.deepEqual(lines, { log: [], error: ['.gitleaks.toml:3: niedozwolona konstrukcja'] });
  lines.error.length = 0;
  assert.equal(cfg.main(['a', 'b'], out), 2);
  assert.deepEqual(lines, { log: [], error: ['użycie: validate-config.js [katalog]'] });
});

test('main bez argumentu czyta katalog bieżący', () => {
  const dir = h.tmpDir('rs-secret-cwd-');
  const previous = process.cwd();
  try {
    h.writeFile(dir, '.gitleaks.toml', '[extend]\n');
    process.chdir(dir);
    const out = { log: () => {}, error: () => {} };
    assert.equal(cfg.main([], out), 2);
    h.writeFile(dir, '.gitleaks.toml', BASE);
    assert.equal(cfg.main([], out), 0);
  } finally {
    process.chdir(previous);
    h.rmDir(dir);
  }
});

test('uruchomienie jako skrypt: kod wyjścia i komunikaty', () => {
  const script = path.join(h.REPO_ROOT, '.github', 'standard', 'secret-scan', 'validate-config.js');
  withTree({ '.gitleaks.toml': BASE }, (dir) => {
    const ok = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /poprawna/);
  });
  withTree({ '.gitleaks.toml': `${BASE}[[rules]]\n` }, (dir) => {
    const bad = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /:3: niedozwolona konstrukcja/);
  });
});
