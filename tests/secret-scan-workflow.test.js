'use strict';
// Kontrakt workflow `secret-scan.yml`: zielony na pliku, czerwony na wariantach naruszających granicę zaufania.
// Rozbiór tekstowy bez zależności (polityka SHA i runnerów: workflow.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');

const read = (...parts) => fs.readFileSync(path.join(h.REPO_ROOT, ...parts), 'utf8');
const TEXT = read('.github', 'workflows', 'secret-scan.yml');
const SCAN = read('.github', 'standard', 'secret-scan', 'scan.sh');
const CI = read('.github', 'workflows', 'ci.yml');

const codeLines = (text) => text.split('\n').filter((line) => !/^\s*#/.test(line));

function jobsOf(text) {
  const lines = text.split('\n');
  const result = {};
  let name = null;
  for (const line of lines.slice(lines.findIndex((l) => l === 'jobs:') + 1)) {
    const key = /^  ([a-z-]+):\s*$/.exec(line);
    if (key) { name = key[1]; result[name] = []; } else if (name) result[name].push(line);
  }
  return result;
}

const permissionsOf = (block) => {
  const from = block.findIndex((line) => /^    permissions:\s*$/.test(line));
  const out = {};
  if (from < 0) return out;
  for (const line of block.slice(from + 1)) {
    const entry = /^      ([a-z-]+): ([a-z]+)/.exec(line);
    if (!entry) break;
    out[entry[1]] = entry[2];
  }
  return out;
};

/** Lista naruszeń kontraktu dla treści workflow (pusta = zgodny). */
function violations(text, scan = SCAN) {
  const out = [];
  const code = codeLines(text);
  const joined = code.join('\n');
  if (!code.includes('permissions: {}')) out.push('brak permissions: {} na poziomie workflow');
  if (!/\n  pull_request_target:\n/.test(`\n${joined}`)) out.push('brak pull_request_target');
  if (/\n  pull_request:/.test(`\n${joined}`)) out.push('pull_request zamiast pull_request_target');
  if (/paths:|paths-ignore:/.test(joined)) out.push('filtr ścieżek');
  if (/^\s+ref:/m.test(joined) || /^\s+repository:/m.test(joined)) out.push('checkout z ref albo repository');
  if (/pull_request\.head|head_ref|head\.sha|head\.ref/.test(joined)) out.push('odwołanie do head PR');
  if (/allow-unsafe-pr-checkout|secrets\./.test(joined)) out.push('allow-unsafe-pr-checkout albo secrets');
  for (const line of code.filter((l) => /^\s+(- )?uses: /.test(l))) if (!/uses: [\w./-]+@[0-9a-f]{40} # v\d/.test(line)) out.push(`akcja bez pinu SHA: ${line.trim()}`);
  for (const line of code.filter((l) => /runs-on:/.test(l))) if (!/runs-on: ubuntu-24\.04$/.test(line)) out.push(`runner: ${line.trim()}`);
  for (const line of code.filter((l) => /^\s+run:/.test(l))) if (/\$\{\{/.test(line)) out.push(`interpolacja w run: ${line.trim()}`);
  if (/--verbose|-v /.test(joined + scan.split('\n').filter((l) => /gitleaks|GITLEAKS_BIN/.test(l)).join('\n'))) out.push('--verbose');
  if (!/--redact/.test(scan)) out.push('brak --redact');
  if (!/--exit-code 42/.test(scan)) out.push('brak --exit-code 42');
  if (!/--proto '=https' --tlsv1\.2/.test(scan)) out.push('pobranie bez --proto/--tlsv1.2');
  if (scan.indexOf('validate-config.js') > scan.indexOf('"$GITLEAKS_BIN" git')) out.push('walidacja konfiguracji po skanie');
  const jobs = jobsOf(text);
  for (const [name, block] of Object.entries(jobs)) {
    if (/^\s+name: secret-scan-head\s*$/m.test(block.join('\n'))) out.push(`job ${name} nazywa się jak kontekst statusu`);
    const perms = permissionsOf(block);
    const writes = Object.entries(perms).filter(([, v]) => v === 'write').map(([k]) => k);
    if (writes.length > 0 && !(['start', 'report', 'reconcile'].includes(name) && writes.join() === 'statuses')) out.push(`zapis uprawnień w jobie ${name}: ${writes}`);
    if (perms.contents !== 'read') out.push(`job ${name} bez contents: read`);
  }
  if (jobs.scan && /cancel/.test(jobs.scan.join('\n')) === true) out.push('anulowanie w scan');
  if (!/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request_target' \}\}/.test(joined)) out.push('cancel-in-progress nie tylko dla PR');
  return out;
}

test('workflow jest zgodny z kontraktem (brak naruszeń)', () => {
  assert.deepEqual(violations(TEXT), []);
});

test('zestaw jobów, warunki zdarzeń i dokładnie jedna komenda w każdym', () => {
  const all = jobsOf(TEXT);
  assert.deepEqual(Object.keys(all), ['start', 'scan', 'report', 'reconcile', 'scan-all']);
  const commands = {
    start: 'node .github/standard/secret-scan/scan_status.js start',
    scan: 'bash .github/standard/secret-scan/scan.sh --pr "$PR_NUMBER" --base "$BASE_SHA" --head "$HEAD_SHA"',
    report: 'node .github/standard/secret-scan/scan_status.js report',
    reconcile: 'node .github/standard/secret-scan/scan_status.js reconcile',
    'scan-all': 'bash .github/standard/secret-scan/scan.sh --all',
  };
  for (const [name, block] of Object.entries(all)) {
    const runs = block.filter((line) => /^\s+run:/.test(line)).map((line) => line.replace(/^\s+run: /, ''));
    assert.deepEqual(runs, [commands[name]], name);
  }
  assert.match(all.start.join('\n'), /if: github\.event_name == 'pull_request_target'/);
  assert.match(all.scan.join('\n'), /needs: \[start\]/);
  assert.match(all.report.join('\n'), /needs: \[start, scan\]\n    if: always\(\) && github\.event_name == 'pull_request_target'/);
  assert.match(all.reconcile.join('\n'), /if: github\.event_name == 'push'/);
  assert.match(all['scan-all'].join('\n'), /if: github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch' \|\| github\.event_name == 'schedule'/);
});

test('uprawnienia: statuses write tylko start, report, reconcile; scan i scan-all tylko contents read', () => {
  const all = jobsOf(TEXT);
  assert.deepEqual(permissionsOf(all.start), { contents: 'read', 'pull-requests': 'read', statuses: 'write' });
  assert.deepEqual(permissionsOf(all.report), { contents: 'read', 'pull-requests': 'read', statuses: 'write' });
  assert.deepEqual(permissionsOf(all.reconcile), { contents: 'read', 'pull-requests': 'read', statuses: 'write' });
  assert.deepEqual(permissionsOf(all.scan), { contents: 'read' });
  assert.deepEqual(permissionsOf(all['scan-all']), { contents: 'read' });
});

test('wyzwalacze: sobota, ręcznie, push na main, pull_request_target z czterema typami', () => {
  const on = TEXT.slice(TEXT.indexOf('\non:'), TEXT.indexOf('\npermissions:'));
  assert.match(on, /schedule:\n    - cron: '\d+ \d+ \* \* 6'/);
  assert.match(on, /\n  workflow_dispatch:\n/);
  assert.match(on, /\n  push:\n    branches: \[main\]\n/);
  assert.match(on, /\n  pull_request_target:\n    types: \[opened, synchronize, reopened, ready_for_review\]\n/);
});

test('wartości zdarzeń tylko przez env; żadne wykonanie z pobranej historii (jedyne kroki: checkout, node, skrypty kontroli)', () => {
  const code = codeLines(TEXT);
  for (const line of code.filter((l) => /\$\{\{/.test(l))) {
    assert.ok(/^\s+(GH_TOKEN|GITHUB_TOKEN|PR_NUMBER|HEAD_SHA|BASE_SHA|START_RESULT|SCAN_RESULT|RUN_ID): \$\{\{ [a-z_.]+ \}\}$/.test(line)
      || /^\s+(head|base): \$\{\{ steps\.status\.outputs\.(head|base) \}\}$/.test(line)
      || /^  group: secret-scan-\$\{\{ github\.event_name \}\}-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}$/.test(line)
      || /^  cancel-in-progress: /.test(line), line);
  }
  const uses = code.filter((l) => /^\s+(- )?uses: /.test(l)).map((l) => l.trim().replace(/@.*/, ''));
  assert.ok(uses.every((u) => /uses: actions\/(checkout|setup-node)$/.test(u)), uses.join());
});

test('wersja i suma gitleaksa w scan.sh zgodne z ci.yml', () => {
  const version = /GITLEAKS_VERSION="([\d.]+)"/.exec(SCAN)[1];
  const sha = /GITLEAKS_SHA256="([0-9a-f]{64})"/.exec(SCAN)[1];
  assert.ok(CI.includes(version), 'wersja w ci.yml');
  assert.ok(CI.includes(sha), 'suma w ci.yml');
});

test('wpis w manifeście: workflow i trzy pliki skanu jako exact i critical', () => {
  const manifest = JSON.parse(read('manifest.json'));
  for (const file of ['.github/workflows/secret-scan.yml', '.github/standard/secret-scan/scan.sh', '.github/standard/secret-scan/scan_status.js', '.github/standard/secret-scan/validate-config.js']) {
    const entry = manifest.files.find((candidate) => candidate.path === file);
    assert.ok(entry, file);
    assert.equal(entry.kind, 'exact');
    assert.equal(entry.critical, true);
    assert.notEqual(entry.overridable, true);
  }
});

// ---------------------------------------------------------------- kontrola ujemna: wariant psuje, kontrakt pada

const variants = {
  'tag zamiast SHA': (t) => t.replace(/actions\/checkout@[0-9a-f]{40} # v7\.0\.1/, 'actions/checkout@v4 # v4'),
  'ubuntu-latest': (t) => t.replace('runs-on: ubuntu-24.04', 'runs-on: ubuntu-latest'),
  'pull_request zamiast pull_request_target': (t) => t.replace('  pull_request_target:\n', '  pull_request:\n'),
  'ref w checkout': (t) => t.replace('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.event.pull_request.head.sha }}'),
  'interpolacja w run': (t) => t.replace('scan.sh --all', 'scan.sh --all ${{ github.head_ref }}'),
  'brak permissions na poziomie workflow': (t) => t.replace('permissions: {}\n', ''),
  'statuses write w scan': (t) => t.replace('      contents: read  # bez zapisu statusów', '      contents: read\n      statuses: write'),
  'job nazwany jak kontekst': (t) => t.replace('    name: report', '    name: secret-scan-head'),
  'filtr ścieżek': (t) => t.replace('  pull_request_target:\n', '  pull_request_target:\n    paths: [src/**]\n'),
  'cancel-in-progress zawsze': (t) => t.replace("cancel-in-progress: ${{ github.event_name == 'pull_request_target' }}", 'cancel-in-progress: true'),
  'allow-unsafe-pr-checkout': (t) => t.replace('persist-credentials: false', 'persist-credentials: false\n          allow-unsafe-pr-checkout: true'),
  'secrets': (t) => t.replace('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.TOKEN }}'),
};
for (const [name, mutate] of Object.entries(variants)) {
  test(`kontrola ujemna kontraktu: wariant „${name}" jest odrzucony`, () => {
    const changed = mutate(TEXT);
    assert.notEqual(changed, TEXT, 'wariant nic nie zmienił');
    assert.notDeepEqual(violations(changed), []);
  });
}

const scanVariants = {
  'brak --redact': (s) => s.replace(/--redact /g, ''),
  'brak --exit-code 42': (s) => s.replace(/--exit-code 42/g, ''),
  'dodane --verbose': (s) => s.replace('--redact --no-banner --exit-code 42 \\', '--redact --verbose --no-banner --exit-code 42 \\'),
  'pobranie bez --proto': (s) => s.replace("--proto '=https' --tlsv1.2 ", ''),
  'walidacja po skanie': (s) => s.replace('node "$HERE/validate-config.js" "$ROOT" || die "konfiguracja skanu niedozwolona, skan się nie zaczyna"', '').replace('control_dir=', 'node "$HERE/validate-config.js" "$ROOT"\ncontrol_dir='),
};
for (const [name, mutate] of Object.entries(scanVariants)) {
  test(`kontrola ujemna kontraktu scan.sh: wariant „${name}" jest odrzucony`, () => {
    const changed = mutate(SCAN);
    assert.notEqual(changed, SCAN, 'wariant nic nie zmienił');
    assert.notDeepEqual(violations(TEXT, changed), []);
  });
}
