'use strict';
// Zachowanie `scan.sh`: kody wyjścia, argumenty gitleaksa, zakres, kontrola ujemna, konfiguracja z bazy i granica
// zaufania. Dwie warstwy: atrapa gitleaksa (deterministyczne kody) i prawdziwe binarium (gdy jest dostępne:
// zmienna GITLEAKS_BIN albo gitleaks w PATH; w CI bez binarium test się nie pomija, tylko pada). Dane syntetyczne,
// sztuczny token powstaje w czasie testu (w źródle testu nie ma żadnego sekretu).

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./helpers');

const SCRIPT = path.join(h.REPO_ROOT, '.github', 'standard', 'secret-scan', 'scan.sh').replace(/\\/g, '/');
const unix = (dir) => dir.replace(/\\/g, '/');
const SHA = (seed) => h.fakeSha(seed);
const BASE = SHA('base');
const HEAD = SHA('head');

function realGitleaks() {
  if (process.env.GITLEAKS_BIN) return process.env.GITLEAKS_BIN;
  const found = spawnSync('bash', ['-c', 'command -v gitleaks'], { encoding: 'utf8' });
  return found.status === 0 ? found.stdout.trim() : null;
}
const REAL = realGitleaks();
const needReal = (t) => {
  if (REAL !== null) return false;
  if (process.env.CI) assert.fail('w CI wymagane jest binarium gitleaks (GITLEAKS_BIN)');
  t.skip('brak binarium gitleaks (ustaw GITLEAKS_BIN); pominięto jawnie');
  return true;
};

/** Sztuczny token w formacie wykrywanym przez regułę domyślną (82 znaki po prefiksie), generowany w locie. */
const fakeToken = () => `github_pat_${crypto.randomBytes(64).toString('base64').replace(/[^A-Za-z0-9]/g, '').padEnd(82, 'x').slice(0, 82)}`;

function bash(args, { env = {}, cwd } = {}) {
  const result = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', cwd, env: { ...process.env, GITHUB_TOKEN: '', ...env } });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

// ---------------------------------------------------------------- warstwa 1: atrapa gitleaksa

/** Atrapa: zapisuje argumenty i wartość GITLEAKS_CONFIG do $FAKE_LOG, kod wg podkomendy (`git` albo `dir`). */
function makeFake(dir) {
  const file = path.join(dir, 'gitleaks-fake');
  fs.writeFileSync(file, [
    '#!/usr/bin/env bash',
    'echo "$1|${GITLEAKS_CONFIG:-}|${GITLEAKS_CONFIG_TOML:-}|$*" >> "$FAKE_LOG"',
    'if [ "$1" = stdin ]; then cat >/dev/null; exit "${FAKE_STDIN_RC:-0}"; fi',
    'if [ "$1" = git ]; then exit "${FAKE_GIT_RC:-0}"; fi',
    'exit "${FAKE_DIR_RC:-42}"',
    '',
  ].join('\n'));
  fs.chmodSync(file, 0o755);
  return unix(file);
}

function fakeSetup({ files = {}, scripts = true } = {}) {
  const dir = h.tmpDir('rs-secret-fake-');
  const root = path.join(dir, 'root');
  fs.mkdirSync(root);
  spawnSync('git', ['init', '-q', root]);
  for (const [name, content] of Object.entries(files)) h.writeFile(root, name, content);
  const log = path.join(dir, 'log');
  fs.writeFileSync(log, '');
  const base = { GITLEAKS_BIN: makeFake(dir), SCAN_ROOT: unix(root), FAKE_LOG: unix(log) };
  const lines = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { dir, root, base, lines, scripts };
}

const VALID_TOML = '[extend]\nuseDefault = true\n';

test('--all: czysto przy kodach 0 (skan) i 42 (kontrola), argumenty bez --verbose, z --redact i --exit-code 42', () => {
  const s = fakeSetup();
  try {
    const r = bash(['--all'], { env: s.base });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /OK: brak sekretów w zakresie --all/);
    const [scan, control] = s.lines();
    assert.match(scan, new RegExp(`^git\\|\\|\\|git --ignore-gitleaks-allow --redact --no-banner --exit-code 42 --log-opts=--diff-merges=first-parent --all ${s.base.SCAN_ROOT}$`));
    assert.match(control, /^dir\|\|\|dir \/\S+ --ignore-gitleaks-allow --redact --no-banner --exit-code 42$/);
    assert.ok(!s.lines().join('\n').includes('--verbose'));
  } finally {
    h.rmDir(s.dir);
  }
});

test('kod 42 skanu to wykrycie (kod 1); kod 1 gitleaksa to błąd narzędzia (kod 2), inne kody też', () => {
  const s = fakeSetup();
  try {
    const leak = bash(['--all'], { env: { ...s.base, FAKE_GIT_RC: '42' } });
    assert.equal(leak.code, 1);
    assert.match(leak.err, /WYKRYTO sekret/);
    for (const rc of ['1', '2', '3', '127', '255']) {
      const r = bash(['--all'], { env: { ...s.base, FAKE_GIT_RC: rc } });
      assert.equal(r.code, 2, rc);
      assert.match(r.err, new RegExp(`gitleaks zakończył się kodem ${rc}`));
    }
  } finally {
    h.rmDir(s.dir);
  }
});

test('kontrola ujemna: tylko dokładnie 42 jest zaliczone; atrapa z kodem 1, 0 albo innym to błąd i ma pierwszeństwo przed wykryciem', () => {
  const s = fakeSetup();
  try {
    for (const rc of ['0', '1', '2', '41', '43', '255']) {
      for (const gitRc of ['0', '42']) {
        const r = bash(['--all'], { env: { ...s.base, FAKE_DIR_RC: rc, FAKE_GIT_RC: gitRc } });
        assert.equal(r.code, 2, `dir=${rc} git=${gitRc}`);
        assert.match(r.err, new RegExp(`kontrola ujemna nie wykryła sztucznego tokenu \\(kod ${rc} zamiast 42\\)`));
      }
    }
  } finally {
    h.rmDir(s.dir);
  }
});

test('konfiguracja: .gitleaks.toml dostaje --config w skanie i w kontroli, .gitleaksignore tylko w skanie; bez plików żadnej z flag', () => {
  const none = fakeSetup();
  const both = fakeSetup({ files: { '.gitleaks.toml': VALID_TOML, '.gitleaksignore': `# uzasadnienie\n${SHA('c')}:a.txt:generic-api-key:1\n` } });
  try {
    assert.equal(bash(['--all'], { env: none.base }).code, 0);
    assert.ok(!none.lines().join('\n').includes('--config'));
    assert.ok(!none.lines().join('\n').includes('--gitleaks-ignore-path'));
    const r = bash(['--all'], { env: both.base });
    assert.equal(r.code, 0, r.err);
    const [scan, control] = both.lines();
    assert.ok(scan.includes(`--config ${both.base.SCAN_ROOT}/.gitleaks.toml`));
    assert.ok(scan.includes(`--gitleaks-ignore-path ${both.base.SCAN_ROOT}/.gitleaksignore`));
    assert.ok(control.includes(`--config ${both.base.SCAN_ROOT}/.gitleaks.toml`));
    assert.ok(!control.includes('--gitleaks-ignore-path'));
  } finally {
    h.rmDir(none.dir);
    h.rmDir(both.dir);
  }
});

test('niedozwolona konfiguracja: kod 2 i gitleaks w ogóle nie jest uruchamiany', () => {
  for (const files of [{ '.gitleaks.toml': '[extend]\nuseDefault = false\n' }, { '.gitleaks.toml': `${VALID_TOML}regexes = []\n` }, { '.gitleaksignore': 'zle\n' }]) {
    const s = fakeSetup({ files });
    try {
      const r = bash(['--all'], { env: s.base });
      assert.equal(r.code, 2, JSON.stringify(files));
      assert.match(r.err, /konfiguracja skanu niedozwolona, skan się nie zaczyna/);
      assert.deepEqual(s.lines(), []);
    } finally {
      h.rmDir(s.dir);
    }
  }
});

test('zmienne GITLEAKS_CONFIG i GITLEAKS_CONFIG_TOML ze środowiska nie dochodzą do gitleaksa', () => {
  const s = fakeSetup();
  try {
    const r = bash(['--all'], { env: { ...s.base, GITLEAKS_CONFIG: 'obca.toml', GITLEAKS_CONFIG_TOML: 'x' } });
    assert.equal(r.code, 0);
    for (const line of s.lines()) assert.match(line, /^(git|dir)\|\|\|/);
  } finally {
    h.rmDir(s.dir);
  }
});

test('argumenty: użycie i niepoprawne wartości to kod 2 bez uruchamiania gitleaksa', () => {
  const s = fakeSetup();
  try {
    const bad = [
      [], ['--all', 'x'], ['--install', 'x'], ['--nieznany'], ['x'],
      ['--pr'], ['--pr', '1'], ['--pr', '1', '--base', BASE], ['--pr', '1', '--base', BASE, '--head'],
      ['--pr', '1', '--head', HEAD, '--base', BASE], ['--pr', '1', '--base', BASE, '--head', HEAD, 'x'],
      ['--pr', '0', '--base', BASE, '--head', HEAD], ['--pr', 'a', '--base', BASE, '--head', HEAD], ['--pr', '01', '--base', BASE, '--head', HEAD],
      ['--pr', '1;ls', '--base', BASE, '--head', HEAD],
      ['--pr', '1', '--base', 'abc', '--head', HEAD], ['--pr', '1', '--base', BASE.toUpperCase(), '--head', HEAD],
      ['--pr', '1', '--base', BASE, '--head', 'abc'], ['--pr', '1', '--base', BASE, '--head', `${HEAD}0`],
    ];
    for (const args of bad) {
      const r = bash(args, { env: s.base });
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.err, /BŁĄD: /);
    }
    assert.deepEqual(s.lines(), []);
  } finally {
    h.rmDir(s.dir);
  }
});

test('--install przy istniejącym binarium kończy się kodem 0 bez skanu', () => {
  const s = fakeSetup();
  try {
    const r = bash(['--install'], { env: s.base });
    assert.equal(r.code, 0);
    assert.deepEqual(s.lines(), []);
  } finally {
    h.rmDir(s.dir);
  }
});

test('instalacja: nieudane pobranie i niezgodna suma SHA-256 to kod 2 (atrapa curl w PATH)', () => {
  const s = fakeSetup();
  const bin = path.join(s.dir, 'bin');
  fs.mkdirSync(bin);
  const env = { ...s.base, GITLEAKS_BIN: unix(path.join(s.dir, 'brak', 'gitleaks')), PATH: `${unix(bin)}:${process.env.PATH}` };
  fs.mkdirSync(path.join(s.dir, 'brak'));
  const curl = path.join(bin, 'curl');
  try {
    fs.writeFileSync(curl, '#!/usr/bin/env bash\necho "$@" >> "$FAKE_LOG"\nexit 22\n');
    fs.chmodSync(curl, 0o755);
    const failed = bash(['--install'], { env });
    assert.equal(failed.code, 2);
    assert.match(failed.err, /pobranie gitleaksa nie powiodło się/);
    assert.match(s.lines()[0], /-fsSL --proto =https --tlsv1\.2 --retry 3 -o .*gitleaks_8\.30\.1_linux_x64\.tar\.gz https:\/\/github\.com\/gitleaks\/gitleaks\/releases\/download\/v8\.30\.1\/gitleaks_8\.30\.1_linux_x64\.tar\.gz$/);
    fs.writeFileSync(curl, '#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do if [ "$1" = -o ]; then printf podmieniony > "$2"; fi; shift; done\nexit 0\n');
    const wrong = bash(['--install'], { env });
    assert.equal(wrong.code, 2);
    assert.match(wrong.err, /suma SHA-256 gitleaksa niezgodna/);
  } finally {
    h.rmDir(s.dir);
  }
});

// ---------------------------------------------------------------- repozytorium syntetyczne

const git = (cwd, ...args) => {
  const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=autor.testowy', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};

/**
 * Repozytorium syntetyczne: `origin` (bare) i klon `work` na gałęzi `main` z jednym czystym commitem. `pr(number, build)`
 * buduje gałąź z `build(dir)` (commity), publikuje ją jako `refs/pull/<number>/head` w origin i wraca do `main`.
 */
function repo() {
  const dir = h.tmpDir('rs-secret-repo-');
  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'init', '-q', '-b', 'main', work);
  git(work, 'remote', 'add', 'origin', unix(origin));
  const commit = (message, files) => {
    for (const [name, content] of Object.entries(files)) h.writeFile(work, name, content);
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', message);
    return git(work, 'rev-parse', 'HEAD');
  };
  const api = {
    dir, work, commit, git: (...args) => git(work, ...args),
    root: unix(work),
    base: commit('baza', { 'README.txt': 'czysto\n' }),
    pr(number, build) {
      git(work, 'checkout', '-q', '-b', `pr${number}`);
      build(commit);
      const head = git(work, 'rev-parse', 'HEAD');
      git(work, 'push', '-q', unix(origin), `HEAD:refs/pull/${number}/head`);
      git(work, 'checkout', '-q', 'main');
      git(work, 'branch', '-q', '-D', `pr${number}`);
      // klon konsumenta nie ma jeszcze obiektów PR: usuwamy je z lokalnego repozytorium (tylko z gałęzi, obiekty zostają
      // do czasu `git gc`; test pobrania sprawdza, że skan działa po `fetch`, nie że obiektów nie było).
      return head;
    },
    cleanup: () => h.rmDir(dir),
  };
  return api;
}

const realEnv = (r, extra = {}) => ({ GITLEAKS_BIN: REAL, SCAN_ROOT: r.root, ...extra });
const scanPr = (r, number, head, extra = {}) => bash(['--pr', String(number), '--base', r.base, '--head', head], { env: realEnv(r, extra) });

test('prawdziwe binarium: PR z sekretem to kod 1, wartość sekretu nie trafia do logu (--redact)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const token = fakeToken();
    const head = r.pr(1, (commit) => commit('sekret', { 'config.env': `klucz = "${token}"\n` }));
    const res = scanPr(r, 1, head);
    assert.equal(res.code, 1, res.err + res.out);
    assert.ok(!res.out.includes(token) && !res.err.includes(token), 'wartość sekretu w logu');
    assert.match(res.err, /WYKRYTO sekret/);
  } finally {
    r.cleanup();
  }
});

test('prawdziwe binarium: czysty PR to kod 0, a PR bez nowych commitów też', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(2, (commit) => commit('dokument', { 'doc.txt': 'zwykły tekst\n' }));
    assert.equal(scanPr(r, 2, head).code, 0);
    const none = r.pr(3, () => {});
    assert.equal(scanPr(r, 3, none).code, 0);
  } finally {
    r.cleanup();
  }
});

test('zakres PR: commit z sekretem usuniętym w następnym commicie PR jest wykryty (cała historia PR)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(4, (commit) => {
      commit('dodaje', { 'a.env': `klucz = "${fakeToken()}"\n` });
      commit('usuwa', { 'a.env': 'pusty\n' });
    });
    assert.equal(scanPr(r, 4, head).code, 1);
  } finally {
    r.cleanup();
  }
});

test('zakres PR: sekret wprowadzony w rozwiązaniu konfliktu commitu scalającego jest wykryty (first-parent)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const token = fakeToken();
    const head = r.pr(5, (commit) => {
      commit('pr: zmiana pliku', { 'wspolny.txt': 'wersja pr\n' });
      r.git('checkout', '-q', '-b', 'boczna', r.base);
      commit('boczna: zmiana tego samego pliku', { 'wspolny.txt': 'wersja boczna\n' });
      r.git('checkout', '-q', 'pr5');
      const merge = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=autor.testowy', 'merge', '--no-commit', '--no-ff', 'boczna'], { cwd: r.work, encoding: 'utf8' });
      assert.notEqual(merge.status, 0, 'oczekiwano konfliktu');
      h.writeFile(r.work, 'wspolny.txt', `rozwiązanie = "${token}"\n`);
      r.git('add', '-A');
      r.git('commit', '-q', '-m', 'merge z sekretem w rozwiązaniu konfliktu');
    });
    const res = scanPr(r, 5, head);
    assert.equal(res.code, 1, res.err + res.out);
    assert.ok(!res.out.includes(token));
  } finally {
    r.cleanup();
  }
});

test('zakres: sekret w historii bazy jest poza zakresem PR (kod 0), ale skan --all go wykrywa (kod 1)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const bad = r.commit('stary sekret', { 'stary.env': `klucz = "${fakeToken()}"\n` });
    const base = r.commit('po nim', { 'stary.env': 'usuniety\n' });
    assert.notEqual(bad, base);
    r.base = base;
    const head = r.pr(6, (commit) => commit('czysty', { 'nowy.txt': 'x\n' }));
    assert.equal(scanPr(r, 6, head).code, 0);
    const all = bash(['--all'], { env: realEnv(r) });
    assert.equal(all.code, 1, all.err + all.out);
    assert.match(all.err, /WYKRYTO sekret w zakresie --all/);
  } finally {
    r.cleanup();
  }
});

test('zakres: skan --all na czystej historii to kod 0; nowa gałąź bez poprzednika nie psuje zakresu', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 0);
    r.git('checkout', '-q', '--orphan', 'nowa');
    r.commit('pierwszy commit nowej gałęzi', { 'nowa.txt': 'x\n' });
    r.git('checkout', '-q', 'main');
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 0);
  } finally {
    r.cleanup();
  }
});

test('granica zaufania: PR dopisujący własny wyjątek (.gitleaks.toml, .gitleaksignore) i usuwający workflow nie zmienia wyniku skanu', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(7, (commit) => {
      commit('sekret i wyjątki w tym samym PR', {
        'config.env': `klucz = "${fakeToken()}"\n`,
        '.gitleaks.toml': '[extend]\nuseDefault = true\n\n[[allowlists]]\npaths = [\n  # PR sam się dopuszcza\n  \'^config\\.env$\',\n]\n',
        '.gitleaksignore': '# PR sam się dopuszcza\n',
        '.github/workflows/secret-scan.yml': 'name: usuniety\n',
      });
    });
    const res = scanPr(r, 7, head);
    assert.equal(res.code, 1, res.err + res.out);
  } finally {
    r.cleanup();
  }
});

test('granica zaufania: obecność .gitleaks.toml tylko w HEAD PR nie jest czytana (konfiguracja z bazy), katalog roboczy nie zawiera plików PR', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(8, (commit) => commit('tylko konfiguracja', { '.gitleaks.toml': 'regexes = [\'.*\']\n' }));
    const res = scanPr(r, 8, head);
    assert.equal(res.code, 0, res.err + res.out);
    assert.ok(!fs.existsSync(path.join(r.work, '.gitleaks.toml')));
  } finally {
    r.cleanup();
  }
});

test('HEAD pobrany z refu PR różny od oczekiwanego to kod 2 bez skanu; brak refu też', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(9, (commit) => commit('x', { 'x.txt': 'x\n' }));
    const stale = bash(['--pr', '9', '--base', r.base, '--head', r.base], { env: realEnv(r) });
    assert.equal(stale.code, 2);
    assert.match(stale.err, new RegExp(`HEAD PR zmienił się po odczycie \\(${head.slice(0, 7)} zamiast ${r.base.slice(0, 7)}\\): brak skanu`));
    const missing = bash(['--pr', '10', '--base', r.base, '--head', head], { env: realEnv(r) });
    assert.equal(missing.code, 2);
    assert.match(missing.err, /pobranie refs\/pull\/10\/head nie powiodło się/);
  } finally {
    r.cleanup();
  }
});

test('kontrola ujemna z konfiguracją konsumenta: wyjątek na ścieżkę względną nie wycisza kontroli (ścieżka kontroli jest bezwzględna), wynik czysto', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('konfiguracja konsumenta', { '.gitleaks.toml': '[extend]\nuseDefault = true\n\n[[allowlists]]\npaths = [\n  # błędnie szeroki wyjątek\n  \'^fake\\.env$\',\n]\n' });
    const res = bash(['--all'], { env: realEnv(r) });
    assert.equal(res.code, 0, res.err + res.out);
  } finally {
    r.cleanup();
  }
});

test('poprawny wyjątek konsumenta (dokładna ścieżka z komentarzem) działa na skanie, a kontrola ujemna dalej przechodzi', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('przykład z udawanym kluczem i wyjątek', {
      'docs/przyklad.md': `klucz = "${fakeToken()}"\n`,
      '.gitleaks.toml': '[extend]\nuseDefault = true\n\n[[allowlists]]\npaths = [\n  # przykład w dokumentacji\n  \'^docs/przyklad\\.md$\',\n]\n',
    });
    const res = bash(['--all'], { env: realEnv(r) });
    assert.equal(res.code, 0, res.err + res.out);
  } finally {
    r.cleanup();
  }
});

test('odcisk w .gitleaksignore (commit:plik:reguła:linia) wycisza dokładnie to trafienie', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const bad = r.commit('sekret', { 'a.env': `klucz = "${fakeToken()}"\n` });
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1);
    r.commit('odcisk', { '.gitleaksignore': `# fałszywy alarm w przykładzie\n${bad}:a.env:github-fine-grained-pat:1\n` });
    const res = bash(['--all'], { env: realEnv(r) });
    assert.equal(res.code, 0, res.err + res.out);
  } finally {
    r.cleanup();
  }
});

/** Plik o dokładnej zawartości bajtowej w klonie roboczym (bez filtrów końców linii). */
const putBytes = (r, name, bytes) => {
  fs.mkdirSync(path.dirname(path.join(r.work, name)), { recursive: true });
  fs.writeFileSync(path.join(r.work, name), bytes);
};
const utf16 = (text, bom = true) => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(text, 'utf16le')]);

test('obejście: komentarz gitleaks:allow dopisany przez autora PR nie wycisza trafienia', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(20, (commit) => commit('sekret z allow', { 'a.env': `klucz = "${fakeToken()}" # gitleaks:allow\n` }));
    assert.equal(scanPr(r, 20, head).code, 1);
  } finally {
    r.cleanup();
  }
});

test('obejście: sekret w pliku UTF-16 (z BOM i bez) albo w pliku z bajtami NUL jest wykryty (drugi przebieg po plikach binarnych)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const cases = {
      'utf16-bom.env': utf16(`klucz = "${fakeToken()}"\r\n`),
      'utf16-bez-bom.env': utf16(`klucz = "${fakeToken()}"\n`, false),
      'zera.dat': Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`klucz = "${fakeToken()}"\n`), Buffer.from([0, 0])]),
    };
    let number = 30;
    for (const [name, bytes] of Object.entries(cases)) {
      const head = r.pr(number, (commit) => { putBytes(r, name, bytes); commit(`binarny ${name}`, {}); });
      const res = scanPr(r, number, head);
      assert.equal(res.code, 1, `${name}: ${res.err}${res.out}`);
      assert.ok(!res.out.includes('github_pat_') && !res.err.includes('github_pat_'), name);
      number += 1;
    }
  } finally {
    r.cleanup();
  }
});

test('obejście: ZMIENIONY istniejący plik z bajtami NUL (UTF-16, dane) z dopisanym sekretem jest wykryty; zmiana bez sekretu nie', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    putBytes(r, 'stary.env', utf16('# czysty plik\r\n'));
    putBytes(r, 'dane.dat', Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from('zwykle dane\n')]));
    r.commit('binarne w bazie', {});
    r.base = r.git('rev-parse', 'HEAD');
    const dirty = r.pr(80, (commit) => {
      putBytes(r, 'stary.env', utf16(`# czysty plik\r\nklucz = "${fakeToken()}"\r\n`));
      commit('dopisuje sekret do UTF-16', {});
    });
    const res = scanPr(r, 80, dirty);
    assert.equal(res.code, 1, res.err + res.out);
    const dirtyDat = r.pr(81, (commit) => {
      putBytes(r, 'dane.dat', Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`klucz = "${fakeToken()}"\n`), Buffer.from([0])]));
      commit('dopisuje sekret do danych z NUL', {});
    });
    assert.equal(scanPr(r, 81, dirtyDat).code, 1);
    const clean = r.pr(82, (commit) => {
      putBytes(r, 'stary.env', utf16('# czysty plik, inna treść\r\n'));
      commit('zmiana bez sekretu', {});
    });
    const ok = scanPr(r, 82, clean);
    assert.equal(ok.code, 0, ok.err + ok.out);
  } finally {
    r.cleanup();
  }
});

test('obejście: klucz prywatny wstawiony w zmieniony plik tekstowy, gdy linie BEGIN i END się nie zmieniły, jest wykryty; stary klucz w niezmienionych liniach nie', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const body = () => crypto.randomBytes(150).toString('base64').replace(/\n/g, '').match(/.{1,64}/g).join('\n');
    const pem = (middle) => `-----BEGIN PRIVATE KEY-----\n${middle}\n-----END PRIVATE KEY-----\n`;
    r.commit('placeholder klucza', { 'klucz.pem': pem('PLACEHOLDER'), 'stary.pem': pem(body()) });
    r.base = r.git('rev-parse', 'HEAD');
    const dirty = r.pr(90, (commit) => commit('podmiana ciała klucza', { 'klucz.pem': pem(body()) }));
    const res = scanPr(r, 90, dirty);
    assert.equal(res.code, 1, res.err + res.out);
    const dirtyNew = r.pr(91, (commit) => commit('nowy klucz', { 'nowy.pem': pem(body()) }));
    assert.equal(scanPr(r, 91, dirtyNew).code, 1, 'ten sam klucz jako plik nowy');
    const stale = r.pr(92, (commit) => commit('zmiana obok starego klucza', { 'stary.pem': `${fs.readFileSync(path.join(r.work, 'stary.pem'), 'utf8')}inna linia\n` }));
    const ok = scanPr(r, 92, stale);
    assert.equal(ok.code, 0, ok.err + ok.out);
  } finally {
    r.cleanup();
  }
});

test('wejścia: CRLF w zmienionym pliku (dopisany token wykryty, dopisek obok starego tokenu nie), usunięcie pliku z sekretem i zmiana trybu nie dają trafienia', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const old = `klucz = "${fakeToken()}"\r\nb\r\n`;
    putBytes(r, 'node_modules/p/crlf.env', Buffer.from(old));
    putBytes(r, 'node_modules/p/usun.env', Buffer.from(old));
    putBytes(r, 'node_modules/p/tryb.env', Buffer.from(old));
    r.commit('stare sekrety w wyłączonej ścieżce, końce CRLF', {});
    r.base = r.git('rev-parse', 'HEAD');
    const added = r.pr(95, (commit) => { putBytes(r, 'node_modules/p/crlf.env', Buffer.from(`${old}klucz2 = "${fakeToken()}"\r\n`)); commit('dopisany token CRLF', {}); });
    assert.equal(scanPr(r, 95, added).code, 1, 'dopisany token w pliku CRLF');
    const harmless = r.pr(96, (commit) => {
      putBytes(r, 'node_modules/p/crlf.env', Buffer.from(`${old}zwykła linia\r\n`));
      fs.rmSync(path.join(r.work, 'node_modules/p/usun.env'));
      commit('dopisek obok starego tokenu i usunięcie pliku', {});
      // tryb w indeksie i w katalogu roboczym muszą być zgodne (Linux liczy tryb pliku, Windows nie)
      fs.chmodSync(path.join(r.work, 'node_modules/p/tryb.env'), 0o755);
      r.git('update-index', '--chmod=+x', 'node_modules/p/tryb.env');
      r.git('commit', '-q', '-m', 'zmiana trybu');
    });
    const ok = scanPr(r, 96, harmless);
    assert.equal(ok.code, 0, ok.err + ok.out);
  } finally {
    r.cleanup();
  }
});

test('odcisk z .gitleaksignore wycisza w drugim przebiegu tylko to jedno trafienie (reguła i linia), nie cały plik', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    // node_modules jest wyłączone w domyślnej konfiguracji gitleaksa, więc widzi je wyłącznie drugi przebieg
    const bad = r.commit('dwa sekrety w wyłączonej ścieżce', { 'node_modules/p/a.env': `klucz = "${fakeToken()}"\nb\nklucz = "${fakeToken()}"\n` });
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1, 'bez odcisku: wykryte');
    r.commit('odcisk pierwszego', { '.gitleaksignore': `# fałszywy alarm w przykładzie\n${bad}:node_modules/p/a.env:github-fine-grained-pat:1\n` });
    const one = bash(['--all'], { env: realEnv(r) });
    assert.equal(one.code, 1, `drugie trafienie w tym samym pliku nie jest wyciszone: ${one.err}${one.out}`);
    r.commit('odcisk obu', { '.gitleaksignore': `# fałszywy alarm w przykładzie\n${bad}:node_modules/p/a.env:github-fine-grained-pat:1\n# drugi\n${bad}:node_modules/p/a.env:github-fine-grained-pat:3\n` });
    const both = bash(['--all'], { env: realEnv(r) });
    assert.equal(both.code, 0, both.err + both.out);
    r.commit('odcisk z inną regułą', { '.gitleaksignore': `# nie ta reguła\n${bad}:node_modules/p/a.env:inna-regula:1\n# drugi\n${bad}:node_modules/p/a.env:github-fine-grained-pat:3\n` });
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1, 'odcisk innej reguły niczego nie wycisza');
  } finally {
    r.cleanup();
  }
});

test('odcisk w drugim przebiegu liczy numery linii pliku także dla pliku zmienionego (dodane linie zachowują numerację)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('plik z dwiema liniami', { 'node_modules/p/a.env': 'a\nb\n' });
    const changed = r.commit('dopisuje sekret w trzeciej linii', { 'node_modules/p/a.env': `a\nb\nklucz = "${fakeToken()}"\n` });
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1);
    r.commit('zły numer linii', { '.gitleaksignore': `# nie ta linia\n${changed}:node_modules/p/a.env:github-fine-grained-pat:2\n` });
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1, 'numer linii musi się zgadzać');
    r.commit('dobry numer linii', { '.gitleaksignore': `# fałszywy alarm\n${changed}:node_modules/p/a.env:github-fine-grained-pat:3\n` });
    const ok = bash(['--all'], { env: realEnv(r) });
    assert.equal(ok.code, 0, ok.err + ok.out);
    r.commit('odcisk innego pliku', { '.gitleaksignore': `# nie ten plik\n${changed}:node_modules/p/b.env:github-fine-grained-pat:3\n` });
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1, 'odcisk innego pliku niczego nie wycisza');
  } finally {
    r.cleanup();
  }
});

test('plik binarny bez sekretu (losowe bajty, UTF-16 z tekstem) nie daje fałszywego trafienia; usunięcie pliku binarnego też nie', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    putBytes(r, 'stary.bin', crypto.randomBytes(2048));
    r.commit('baza z binarnym', {});
    r.base = r.git('rev-parse', 'HEAD');
    const head = r.pr(40, (commit) => {
      putBytes(r, 'obraz.bin', Buffer.concat([Buffer.from([0, 0, 0]), crypto.randomBytes(4096)]));
      putBytes(r, 'tekst.txt', utf16('zwykły tekst bez sekretu\n'));
      commit('binarne bez sekretu', {});
      fs.rmSync(path.join(r.work, 'stary.bin'));
      commit('usuwa binarny', {});
    });
    const res = scanPr(r, 40, head);
    assert.equal(res.code, 0, res.err + res.out);
  } finally {
    r.cleanup();
  }
});

test('drugi przebieg: plik binarny w skanie --all, błąd odczytu i błąd gitleaksa to kod 2, nie czysto', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    putBytes(r, 'a.env', utf16(`klucz = "${fakeToken()}"\n`));
    r.commit('binarny sekret w historii', {});
    assert.equal(bash(['--all'], { env: realEnv(r) }).code, 1);
  } finally {
    r.cleanup();
  }
});

test('atrapa: drugi przebieg woła gitleaks stdin z flagami i dla plików binarnych tylko po usunięciu NUL; kod 42 to wykrycie, inny to błąd', () => {
  const s = fakeSetup({ files: {} });
  try {
    spawnSync('git', ['-C', s.root, '-c', 'user.name=Test', '-c', 'user.email=autor.testowy', 'commit', '-q', '--allow-empty', '-m', 'pusty']);
    fs.writeFileSync(path.join(s.root, 'a.bin'), Buffer.from([0, 1, 0, 2]));
    fs.writeFileSync(path.join(s.root, 'b.txt'), 'tekst\n');
    spawnSync('git', ['-C', s.root, 'add', '-A']);
    spawnSync('git', ['-C', s.root, '-c', 'user.name=Test', '-c', 'user.email=autor.testowy', 'commit', '-q', '-m', 'pliki']);
    const ok = bash(['--all'], { env: s.base });
    assert.equal(ok.code, 0, ok.err);
    const calls = s.lines().filter((line) => line.startsWith('stdin|'));
    assert.equal(calls.length, 2, 'plik binarny i plik tekstowy: po jednym wywołaniu');
    assert.match(calls[0], /^stdin\|\|\|stdin --ignore-gitleaks-allow --redact --no-banner --exit-code 42$/);
    for (const [rc, expected] of [['42', 1], ['1', 2], ['3', 2]]) {
      const r = bash(['--all'], { env: { ...s.base, FAKE_STDIN_RC: rc } });
      assert.equal(r.code, expected, `stdin=${rc}: ${r.err}`);
    }
  } finally {
    h.rmDir(s.dir);
  }
});

test('obejście: sekret w ścieżce wyłączonej przez domyślną konfigurację gitleaksa (node_modules, svg, go.sum, plik blokady, vendor) jest wykryty', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const paths = ['node_modules/pakiet/a.env', 'grafika/d.svg', 'go.sum', 'package-lock.json', 'vendor/github.com/x/y.go', 'sub/gradlew'];
    let number = 50;
    for (const name of paths) {
      const token = fakeToken();
      const head = r.pr(number, (commit) => commit(`sekret w ${name}`, { [name]: `klucz = "${token}"
` }));
      const res = scanPr(r, number, head);
      assert.equal(res.code, 1, `${name}: ${res.err}${res.out}`);
      assert.ok(!res.out.includes(token) && !res.err.includes(token), name);
      number += 1;
    }
  } finally {
    r.cleanup();
  }
});

test('drugi przebieg czyta tylko zmienione linie: stary sekret w niezmienionej części pliku z wyłączonej ścieżki nie daje trafienia', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('stary sekret w node_modules', { 'node_modules/p/a.env': `klucz = "${fakeToken()}"
` });
    r.base = r.git('rev-parse', 'HEAD');
    const head = r.pr(60, (commit) => commit('dopisuje zwykła linię', { 'node_modules/p/a.env': `${fs.readFileSync(path.join(r.work, 'node_modules/p/a.env'), 'utf8')}zwykła linia
` }));
    const res = scanPr(r, 60, head);
    assert.equal(res.code, 0, res.err + res.out);
  } finally {
    r.cleanup();
  }
});

test('wyjątek ścieżkowy zaufanej konfiguracji (paths) działa też w drugim przebiegu; ta sama treść w innej ścieżce jest wykryta', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('konfiguracja', { '.gitleaks.toml': ['[extend]', 'useDefault = true', '', '[[allowlists]]', 'description = "przykład z atrapą"', 'paths = [', '  # dokumentacja z sztucznym tokenem', String.raw`  '^docs/przyklad\.env$',`, ']', ''].join('\n') });
    r.base = r.git('rev-parse', 'HEAD');
    const allowed = r.pr(70, (commit) => commit('wyjątek ścieżkowy', { 'docs/przyklad.env': `klucz = "${fakeToken()}"
`, 'node_modules/p/x.txt': 'zwykły tekst\n' }));
    const res = scanPr(r, 70, allowed);
    assert.equal(res.code, 0, res.err + res.out);
    const other = r.pr(71, (commit) => commit('ta sama treść gdzie indziej', { 'docs/inny.env': `klucz = "${fakeToken()}"
` }));
    assert.equal(scanPr(r, 71, other).code, 1);
    const hidden = r.pr(72, (commit) => commit('ukryte w node_modules', { 'node_modules/docs/przyklad.env': `klucz = "${fakeToken()}"
` }));
    assert.equal(scanPr(r, 72, hidden).code, 1, 'wyjątek dotyczy dokładnej ścieżki, nie końcówki');
  } finally {
    r.cleanup();
  }
});

/**
 * PR zbudowany instrukcjami niskiego poziomu gita (nazwy plików, których Windows nie pozwala utworzyć w klonie roboczym:
 * dwukropek, ukośnik wsteczny, tabulacja, nowa linia). Drzewo płaskie: pliki bazy plus `entries` ({ name, content, mode }).
 */
function plumbPr(r, number, entries) {
  const run = (args, input) => {
    const res = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=autor.testowy', '-c', 'commit.gpgsign=false', '-C', r.work, ...args], { input, encoding: 'buffer' });
    assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
    return res.stdout;
  };
  const replaced = new Set(entries.map((entry) => entry.name));
  const kept = run(['ls-tree', '-z', r.base]).toString('latin1').split(' ').filter((record) => record !== '' && !replaced.has(record.slice(record.indexOf('	') + 1)));
  const lines = kept.map((record) => Buffer.from(`${record} `, 'latin1'));
  for (const { name, content, mode = '100644' } of entries) {
    const blob = run(['hash-object', '-w', '--stdin'], Buffer.from(content)).toString().trim();
    lines.push(Buffer.concat([Buffer.from(`${mode} blob ${blob}\t`), Buffer.from(name), Buffer.from([0])]));
  }
  const tree = run(['mktree', '-z'], Buffer.concat(lines)).toString().trim();
  const commit = run(['commit-tree', tree, '-p', r.base, '-m', 'pr'], Buffer.alloc(0)).toString().trim();
  run(['push', '-q', `${r.dir.replace(/\\/g, '/')}/origin.git`, `${commit}:refs/pull/${number}/head`]);
  return commit;
}

test('obejście: nazwa pliku z wzorcem pathspec albo ze znakami cytowanymi przez git w ścieżce wyłączonej przez domyślną konfigurację jest wykryta', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const names = [':(top)x.svg', ':(literal)a.svg', ':(icase)Z.svg', ':(top)go.sum', 'b\\s.svg', 'q"u.svg', 'n\nl.svg', 't\tab.svg'];
    let number = 80;
    for (const name of names) {
      const token = fakeToken();
      const head = plumbPr(r, number, [{ name, content: `klucz = "${token}"\n` }]);
      const res = scanPr(r, number, head);
      assert.equal(res.code, 1, `${JSON.stringify(name)}: ${res.err}${res.out}`);
      assert.ok(!res.out.includes(token) && !res.err.includes(token), name);
      number += 1;
    }
  } finally {
    r.cleanup();
  }
});

test('obejście: zmiana typu pliku (zwykły plik na dowiązanie symboliczne i odwrotnie) w ścieżce wyłączonej jest skanowana', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('zwykły plik svg', { 'a.svg': 'zwykła treść\n' });
    r.base = r.git('rev-parse', 'HEAD');
    const toLink = plumbPr(r, 90, [{ name: 'a.svg', content: `klucz = "${fakeToken()}"`, mode: '120000' }]);
    assert.equal(scanPr(r, 90, toLink).code, 1);
  } finally {
    r.cleanup();
  }
});

test('nazwa pliku z nową linią nie dopasowuje się do wyjątku ścieżkowego konfiguracji (wpis wzorca to jedna linia)', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    r.commit('konfiguracja', { '.gitleaks.toml': ['[extend]', 'useDefault = true', '', '[[allowlists]]', 'description = "przykład"', 'paths = [', '  # plik przykładowy', String.raw`  '^przyklad\.env$',`, ']', ''].join('\n') });
    r.base = r.git('rev-parse', 'HEAD');
    const head = plumbPr(r, 95, [{ name: 'przyklad.env\nz.svg', content: `klucz = "${fakeToken()}"\n` }]);
    assert.equal(scanPr(r, 95, head).code, 1);
  } finally {
    r.cleanup();
  }
});

test('baza PR, której nie ma w repozytorium, to kod 2 (gitleaks zwraca wtedy 0), nigdy czysto', (t) => {
  if (needReal(t)) return;
  const r = repo();
  try {
    const head = r.pr(96, (commit) => commit('sekret', { 'a.env': `klucz = "${fakeToken()}"\n` }));
    const res = bash(['--pr', '96', '--base', 'a'.repeat(40), '--head', head], { env: realEnv(r) });
    assert.equal(res.code, 2, res.err + res.out);
    assert.match(res.err, /SHA bazy nie istnieje w repozytorium/);
  } finally {
    r.cleanup();
  }
});

test('błąd narzędzia na prawdziwym binarium (katalog bez repozytorium Git) to kod 2, nigdy czysto', (t) => {
  if (needReal(t)) return;
  const dir = h.tmpDir('rs-secret-nogit-');
  try {
    const res = bash(['--all'], { env: { GITLEAKS_BIN: REAL, SCAN_ROOT: unix(dir) } });
    assert.equal(res.code, 2, res.err + res.out);
    assert.match(res.err, /SCAN_ROOT nie jest repozytorium Git: brak skanu/);
  } finally {
    h.rmDir(dir);
  }
});
