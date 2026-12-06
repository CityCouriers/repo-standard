'use strict';
// Walidacja konfiguracji skanu sekretów: kotwice wyrażeń, komunikaty, stan sekcji i granice. Uzupełnia
// `secret-scan-config.test.js`. Dane wyłącznie syntetyczne.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./helpers');
const cfg = require('../.github/standard/secret-scan/validate-config');

const SHA = 'a'.repeat(40);
const BASE = '[extend]\nuseDefault = true\n';
const withAllowlist = (body) => `${BASE}\n[[allowlists]]\n${body}`;
const problemsOf = (text) => cfg.validateToml(text);
const ENTRY = `commits = [\n  # uzasadnienie\n  '${SHA}',\n]\n`;
const NO_ENTRY = (line) => `.gitleaks.toml:${line}: blok [[allowlists]] bez wpisu w paths albo commits`;
const pathsBlock = (entry) => withAllowlist(`paths = [\n  # uzasadnienie\n  ${entry}\n]\n`);
const commitsBlock = (entry) => withAllowlist(`commits = [\n  # uzasadnienie\n  ${entry}\n]\n`);
const SEGMENT = '.gitleaks.toml:7: niedozwolony segment ścieżki';
const SLASH = '.gitleaks.toml:7: ścieżka musi wskazywać plik (bez początkowego i końcowego `/`)';

test('toml: wpis ścieżki, ostatni bez przecinka też; dopiski przed i po wpisie są odrzucone', () => {
  assert.deepEqual(problemsOf(pathsBlock("'^a\\.md$'")), []);
  assert.deepEqual(problemsOf(pathsBlock("'^a\\.md$',")), []);
  for (const bad of ["x '^a\\.md$',", "'^a\\.md$', x", "'^a\\.md$'x", "'^a\\.md$',,"]) assert.ok(problemsOf(pathsBlock(bad)).length > 0, bad);
});

test('toml: wpis commitu, dopiski przed i po są odrzucone', () => {
  assert.deepEqual(problemsOf(commitsBlock(`'${SHA}'`)), []);
  assert.deepEqual(problemsOf(commitsBlock(`'${SHA}',`)), []);
  for (const bad of [`x '${SHA}',`, `'${SHA}', x`, `'${SHA}'x`]) assert.ok(problemsOf(commitsBlock(bad)).length > 0, bad);
});

test('toml: description i title tylko w całości, w obu rodzajach cudzysłowu', () => {
  assert.deepEqual(problemsOf(withAllowlist(`description = 'a'\n${ENTRY}`)), []);
  assert.deepEqual(problemsOf(withAllowlist(`description = "a"\n${ENTRY}`)), []);
  for (const bad of ['x description = "a"', 'description = "a" x', 'description = "a\\b"']) assert.ok(problemsOf(withAllowlist(`${bad}\n${ENTRY}`)).length > 0, bad);
  assert.deepEqual(problemsOf(`title = 'a "b" c'\n${BASE}`), []);
  assert.deepEqual(problemsOf(`title = "a 'b' c"\n${BASE}`), []);
  for (const bad of ['x title = "a"', 'title = "a" x', 'title = "a\\b"', "title = 'a'b'", 'title = "a"b"']) assert.ok(problemsOf(`${bad}\n${BASE}`).length > 0, bad);
});

test('toml: zamknięcie tablicy tylko samym nawiasem (z wcięciem), nie linią z dopiskiem', () => {
  assert.ok(problemsOf(withAllowlist("paths = [\n  # c\n  'a'\n  x ]\n")).length > 0);
  assert.ok(problemsOf(withAllowlist("paths = [\n  # c\n  '^a\\.md$',\n  x ]\n")).length > 0, 'linia z dopiskiem przed ] nie zamyka tablicy');
  assert.deepEqual(problemsOf(withAllowlist("paths = [\n  # c\n  '^a\\.md$'\n  ]\n")), []);
  assert.ok(problemsOf(withAllowlist("paths = [\n  # c\n  '^a\\.md$'\n] x\n")).length > 0);
});

test('toml: komunikaty ścieżek rozróżniają przyczynę (segment kropkowy, pusty, ukośnik)', () => {
  for (const entry of ["'^a/\\.$'", "'^a/\\.\\.$'", "'^\\.$'", "'^a//b$'", "'^a/\\./b$'"]) assert.deepEqual(problemsOf(pathsBlock(entry)), [SEGMENT], entry);
  for (const entry of ["'^a/$'", "'^/a$'"]) assert.deepEqual(problemsOf(pathsBlock(entry)), [SLASH], entry);
  assert.deepEqual(problemsOf(pathsBlock("'^a/b\\.md$'")), []);
});

test('toml: stan sekcji przeżywa kolejne wiersze i tablice', () => {
  assert.deepEqual(problemsOf(`${BASE}useDefault = true\n`), []);
  const arrays = withAllowlist(
    `paths = [\n  # c\n  '^a\\.md$',\n]\npaths = [\n  # c\n  '^b\\.md$',\n]\ncommits = [\n  # c\n  '${SHA}',\n]\npaths = [\n  # c\n  '^c\\.md$',\n]\ndescription = "x"\n`,
  );
  assert.deepEqual(problemsOf(arrays), []);
  const twice = withAllowlist(`commits = [\n  # c\n  '${SHA}',\n]\ncommits = [\n  # c\n  '${SHA}',\n]\n`);
  assert.deepEqual(problemsOf(twice), []);
  assert.deepEqual(problemsOf(`${BASE}\n[[allowlists]]\n${ENTRY}\n[[allowlists]]\n${ENTRY}`), []);
});

test('toml: AC-5, każdy blok [[allowlists]] ma wpis w paths albo commits (sam description to błąd)', () => {
  assert.deepEqual(problemsOf(`${BASE}\n[[allowlists]]\ndescription = "a"\n\n[[allowlists]]\ndescription = "b"\n`), [NO_ENTRY(4), NO_ENTRY(7)]);
  assert.deepEqual(problemsOf(`${BASE}\n[[allowlists]]\n${ENTRY}\n[[allowlists]]\ndescription = "b"\n`), [NO_ENTRY(10)]);
  assert.deepEqual(problemsOf(withAllowlist('paths = [\n]\n')), [NO_ENTRY(4)]);
  assert.deepEqual(problemsOf(withAllowlist('')), [NO_ENTRY(4)]);
  assert.deepEqual(problemsOf(`${BASE}\n[[allowlists]]\n${ENTRY}\n[[allowlists]]\n${ENTRY}`), []);
});

test('toml: wpis tablicy wymaga komentarza w linii bezpośrednio przed nim', () => {
  assert.deepEqual(problemsOf(withAllowlist("paths = [\n  '^a\\.md$',\n]\n")), ['.gitleaks.toml:6: wpis bez komentarza uzasadnienia w poprzedniej linii']);
  assert.deepEqual(problemsOf(withAllowlist("paths = [\n  # c\n\n  '^a\\.md$',\n]\n")), [
    ".gitleaks.toml:7: oczekiwano dokładnej ścieżki pliku w postaci '^sciezka\\.rozszerzenie$'",
    '.gitleaks.toml:8: wpis bez komentarza uzasadnienia w poprzedniej linii',
  ]);
});

test('białe znaki i CR: linie z samymi spacjami są puste, CR w środku linii nie jest zdejmowany, CR na końcu tak', () => {
  assert.deepEqual(problemsOf(`${BASE}  \n\t\n`), []);
  assert.deepEqual(cfg.validateIgnore(`  \n\t\n# c\n${SHA}:a.txt:r1:1\n`), []);
  assert.ok(problemsOf('[extend]\nuse\rDefault = true\n').length > 0);
  assert.ok(cfg.validateIgnore(`# c\n${SHA}:a.txt:r\r1:1\n`).length > 0);
  assert.deepEqual(cfg.validateIgnore(`# c\r\n${SHA}:a.txt:r1:1\r\n`), []);
});

test('ignore: pierwsza linia nie ma poprzedniego komentarza', () => {
  assert.deepEqual(cfg.validateIgnore(`${SHA}:a.txt:r1:1\n`), ['.gitleaksignore:1: odcisk bez komentarza uzasadnienia w poprzedniej linii']);
});

test('katalog: brak plików to brak problemów, obecny zły plik jest walidowany, ENOENT z atrapy to brak pliku', () => {
  const dir = h.tmpDir('rs-secret-cfg-');
  try {
    assert.deepEqual(cfg.validateRoot(dir), []);
    h.writeFile(dir, '.gitleaks.toml', 'zle\n');
    assert.ok(cfg.validateRoot(dir).length > 0);
  } finally {
    h.rmDir(dir);
  }
  const missing = { lstatSync: () => { const error = new Error('brak'); error.code = 'ENOENT'; throw error; } };
  assert.deepEqual(cfg.validateRoot('/dowolny', missing), []);
});

test('jako program: bez argumentu czyta katalog bieżący; jako moduł niczego nie uruchamia', () => {
  const dir = h.tmpDir('rs-secret-cfg-cwd-');
  const script = path.join(h.REPO_ROOT, '.github', 'standard', 'secret-scan', 'validate-config.js');
  try {
    h.writeFile(dir, '.gitleaks.toml', 'zle\n');
    const bad = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /\.gitleaks\.toml:1: niedozwolona konstrukcja/);
    const asModule = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(script)})`], { cwd: dir, encoding: 'utf8' });
    assert.equal(asModule.status, 0);
    assert.equal(asModule.stderr, '');
    assert.equal(asModule.stdout, '');
    h.writeFile(dir, '.gitleaks.toml', BASE);
    const good = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    assert.equal(good.status, 0);
    assert.match(good.stdout, /konfiguracja skanu sekretów poprawna/);
  } finally {
    h.rmDir(dir);
  }
});
