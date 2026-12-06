'use strict';
// Status `secret-scan-head` (AC-11) na atrapie API: start, report i reconciler. Dane wyłącznie syntetyczne.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');
const f = require('./drift-fake');
const scan = require('../.github/standard/secret-scan/scan_status');
const status = require('../.github/standard/drift/commit_status');

// Gdyby wstrzyknięty `runScan` został pominięty, prawdziwy `scan.sh` ma natychmiast paść (nie jest repozytorium Git,
// gitleaks to istniejący plik wykonywalny), a nie pobierać gitleaksa z sieci: testy nie wychodzą do sieci.
process.env.GITLEAKS_BIN = process.execPath.replace(/\\/g, '/');
process.env.SCAN_ROOT = h.REPO_ROOT.replace(/\\/g, '/') + '/brak-repozytorium';

const CTX = 'secret-scan-head';
const HEAD = h.fakeSha('ss-head');
const NEW_HEAD = h.fakeSha('ss-new-head');
const BASE = f.BASE_SHA;
const pr = (head) => ({ head, tree: {}, files: [] });
const prs = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, pr(h.fakeSha(`ss${i + 1}`))]));

/** Uruchamia `main` z przechwyceniem wyjścia i katalogiem na GITHUB_OUTPUT / GITHUB_STEP_SUMMARY. */
async function run(argv, { env = {}, deps = {}, gh = f.fakeGitHub({ prs: { 1: pr(HEAD) } }) } = {}) {
  const dir = h.tmpDir('rs-secret-status-');
  const output = path.join(dir, 'output');
  const summary = path.join(dir, 'summary');
  const original = { log: console.log, error: console.error };
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  console.error = (...args) => lines.push(`ERR ${args.join(' ')}`);
  try {
    const code = await scan.main(argv, {
      GITHUB_REPOSITORY: f.REPO, GITHUB_TOKEN: 'test-token', GITHUB_SHA: BASE, GITHUB_REF_NAME: 'main',
      GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, PR_NUMBER: '1', ...env,
    }, { api: gh.api, ...deps });
    const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    return { code, out: lines.join('\n'), gh, output: read(output), summary: read(summary) };
  } finally {
    console.log = original.log;
    console.error = original.error;
    h.rmDir(dir);
  }
}

const REPORT_ENV = { HEAD_SHA: HEAD, BASE_SHA: BASE, START_RESULT: 'success', SCAN_RESULT: 'success', RUN_ID: '4242' };
const states = (gh) => gh.statuses.map((s) => [s.sha, s.context, s.state]);

test('kontekst statusu to secret-scan-head', () => {
  assert.equal(scan.CONTEXT, CTX);
});

test('stateFor: tylko success i failure dają stan; anulowany, pominięty i nieznany nie', () => {
  assert.equal(scan.stateFor('success'), 'success');
  assert.equal(scan.stateFor('failure'), 'failure');
  for (const other of ['cancelled', 'skipped', '', undefined, 'Success', 'neutral']) assert.equal(scan.stateFor(other), null, String(other));
});

test('start: pending na HEAD odczytany z API (nie z danych zdarzenia), wyjścia head i base, opis ze skrótami SHA', async () => {
  const r = await run(['start'], { env: { HEAD_SHA: NEW_HEAD } });
  assert.equal(r.code, 0);
  assert.deepEqual(states(r.gh), [[HEAD, CTX, 'pending']]);
  assert.equal(r.gh.statuses[0].description, `skan w toku (HEAD ${HEAD.slice(0, 7)}, baza ${BASE.slice(0, 7)})`);
  assert.equal(r.output, `head=${HEAD}\nbase=${BASE}\n`);
  assert.match(r.summary, new RegExp(`^## secret-scan PR 1: pending\\n\\n- HEAD ${HEAD.slice(0, 7)}, baza ${BASE.slice(0, 7)}\\n\\n$`));
  assert.match(r.out, /^## secret-scan PR 1: pending\n- HEAD /);
  assert.deepEqual(r.gh.log, ['GET repos/o/r/pulls/1', `POST repos/o/r/statuses/${HEAD}`]);
});

test('start: zły PR_NUMBER, brak GITHUB_OUTPUT, zły GITHUB_SHA albo błąd API to kod 2 i brak statusu', async () => {
  for (const bad of ['0', '-1', '1.5', 'abc', '', '01', '1e3', '9007199254740993']) {
    const r = await run(['start'], { env: { PR_NUMBER: bad } });
    assert.equal(r.code, 2, bad);
    assert.deepEqual(r.gh.statuses, [], bad);
    assert.match(r.out, /PR_NUMBER: oczekiwano numeru PR/);
  }
  const noOutput = await run(['start'], { env: { GITHUB_OUTPUT: '' } });
  assert.equal(noOutput.code, 2);
  assert.deepEqual(noOutput.gh.statuses, []);
  assert.match(noOutput.out, /brak GITHUB_OUTPUT/);
  const badBase = await run(['start'], { env: { GITHUB_SHA: 'abc' } });
  assert.equal(badBase.code, 2);
  assert.deepEqual(badBase.gh.statuses, []);
  assert.match(badBase.out, /GITHUB_SHA: oczekiwano pełnego SHA/);
  const missing = await run(['start'], { env: { PR_NUMBER: '7' } });
  assert.equal(missing.code, 2);
  assert.deepEqual(missing.gh.statuses, []);
  assert.match(missing.out, /HTTP 404/);
});

test('start: błąd zapisu pending to kod 2 i brak wyjść (job scan się nie zacznie)', async () => {
  const gh = f.fakeGitHub({ prs: { 1: pr(HEAD) }, hooks: { onSend: () => { throw new Error('API pada'); } } });
  const r = await run(['start'], { gh });
  assert.equal(r.code, 2);
  assert.equal(r.output, null);
  assert.match(r.out, /API pada/);
});

test('report: success tylko przy wyniku scan success, zapis na HEAD ze start z numerem przebiegu', async () => {
  const r = await run(['report'], { env: REPORT_ENV });
  assert.equal(r.code, 0);
  assert.deepEqual(states(r.gh), [[HEAD, CTX, 'success']]);
  assert.equal(r.gh.statuses[0].description, `brak sekretów (HEAD ${HEAD.slice(0, 7)}, baza ${BASE.slice(0, 7)}, przebieg 4242)`);
  assert.deepEqual(r.gh.log, ['GET repos/o/r/pulls/1', 'GET repos/o/r', 'GET repos/o/r/git/ref/heads/main', `POST repos/o/r/statuses/${HEAD}`]);
  assert.match(r.out, new RegExp(`^## secret-scan PR 1 \\(${HEAD.slice(0, 7)}\\): success\\n- brak sekretów`));
});

test('report: wynik failure daje failure z innym opisem', async () => {
  const r = await run(['report'], { env: { ...REPORT_ENV, SCAN_RESULT: 'failure' } });
  assert.equal(r.code, 0);
  assert.deepEqual(states(r.gh), [[HEAD, CTX, 'failure']]);
  assert.equal(r.gh.statuses[0].description, `wykryto sekret albo błąd skanu (HEAD ${HEAD.slice(0, 7)}, baza ${BASE.slice(0, 7)}, przebieg 4242)`);
});

test('report: anulowany, pominięty, pusty albo nieznany wynik scan nie zapisuje niczego (pending), kod 0', async () => {
  for (const result of ['cancelled', 'skipped', '', 'neutral']) {
    const r = await run(['report'], { env: { ...REPORT_ENV, SCAN_RESULT: result } });
    assert.equal(r.code, 0, result);
    assert.deepEqual(r.gh.statuses, [], result);
    assert.deepEqual(r.gh.log, [], result);
    assert.match(r.out, /status zostaje pending \(nie jest sukcesem\)/);
  }
  const absent = await run(['report'], { env: { ...REPORT_ENV, SCAN_RESULT: undefined } });
  assert.match(absent.out, /wynik skanu: brak:/);
});

test('report: nieudany start to kod 2 bez zapisu, także przy pustych wyjściach i wyniku scan success', async () => {
  for (const startResult of ['failure', 'cancelled', 'skipped', '']) {
    const r = await run(['report'], { env: { ...REPORT_ENV, START_RESULT: startResult, HEAD_SHA: '', BASE_SHA: '' } });
    assert.equal(r.code, 2, startResult);
    assert.deepEqual(r.gh.statuses, [], startResult);
    assert.match(r.out, /job start: .*: wynik nie zapisany/);
  }
  const absent = await run(['report'], { env: { ...REPORT_ENV, START_RESULT: undefined } });
  assert.match(absent.out, /job start: brak:/);
});

test('report: HEAD zmieniony po starcie (nowy commit) to brak zapisu, kod 0', async () => {
  const gh = f.fakeGitHub({ prs: { 1: pr(NEW_HEAD) } });
  const r = await run(['report'], { env: REPORT_ENV, gh });
  assert.equal(r.code, 0);
  assert.deepEqual(gh.statuses, []);
  assert.match(r.out, new RegExp(`HEAD zmienił się w trakcie biegu \\(${HEAD.slice(0, 7)} na ${NEW_HEAD.slice(0, 7)}\\)`));
});

test('report: zły HEAD_SHA, BASE_SHA, RUN_ID albo PR_NUMBER i błąd API to kod 2 bez zapisu', async () => {
  for (const patch of [{ HEAD_SHA: 'abc' }, { BASE_SHA: 'abc' }, { RUN_ID: 'x1' }, { RUN_ID: '' }, { RUN_ID: undefined }, { PR_NUMBER: '0' }]) {
    const r = await run(['report'], { env: { ...REPORT_ENV, ...patch } });
    assert.equal(r.code, 2, JSON.stringify(patch));
    assert.deepEqual(r.gh.statuses, [], JSON.stringify(patch));
  }
  const noPr = await run(['report'], { env: { ...REPORT_ENV, PR_NUMBER: '9' } });
  assert.equal(noPr.code, 2);
  assert.match(noPr.out, /HTTP 404/);
  assert.deepEqual(noPr.gh.statuses, []);
});

test('report: błąd zapisu statusu to kod 2 (nigdy sukces)', async () => {
  const gh = f.fakeGitHub({ prs: { 1: pr(HEAD) }, hooks: { onSend: () => { throw new Error('zapis odrzucony'); } } });
  const r = await run(['report'], { env: REPORT_ENV, gh });
  assert.equal(r.code, 2);
  assert.deepEqual(gh.statuses, []);
});

// ---------------------------------------------------------------- reconciler

/** Atrapa `scan.sh`: zapisuje wywołania i stan statusów w chwili wywołania; wynik z tablicy kodów (po numerze PR). */
function fakeScan(gh, codes = {}) {
  const calls = [];
  const runScan = (args) => {
    calls.push({ args, statusesAtCall: gh.statuses.length });
    return codes[args[1]] ?? 0;
  };
  return { calls, runScan };
}

test('reconcile: pending na wszystkich otwartych PR PRZED pierwszym skanem, potem wynik pary (HEAD, nowa baza)', async () => {
  const gh = f.fakeGitHub({ prs: prs(3) });
  const fake = fakeScan(gh, { 2: 1 });
  const r = await run(['reconcile'], { gh, deps: { runScan: fake.runScan } });
  assert.equal(r.code, 0);
  assert.deepEqual(gh.statuses.map((s) => [s.context, s.state]), [
    [CTX, 'pending'], [CTX, 'pending'], [CTX, 'pending'], [CTX, 'success'], [CTX, 'failure'], [CTX, 'success'],
  ]);
  assert.ok(fake.calls.every((call) => call.statusesAtCall >= 3), 'skan przed ustawieniem pending na wszystkich');
  assert.deepEqual(fake.calls.map((call) => call.args), [1, 2, 3].map((n) => ['--pr', String(n), '--base', BASE, '--head', gh.state.prs[n].head]));
  assert.equal(gh.statuses[0].description, `przeliczanie po zmianie bazy ${BASE.slice(0, 7)}`);
  assert.equal(gh.statuses[3].description, `brak sekretów (HEAD ${gh.state.prs[1].head.slice(0, 7)}, baza ${BASE.slice(0, 7)})`);
  assert.equal(gh.statuses[4].description, `wykryto sekret (HEAD ${gh.state.prs[2].head.slice(0, 7)}, baza ${BASE.slice(0, 7)})`);
  assert.match(r.out, /otwartych PR: 3, przeliczono: 3/);
  assert.match(r.out, new RegExp(`^## secret-scan reconcile \\(${BASE.slice(0, 7)}\\)`, 'm'));
});

test('reconcile: błąd narzędzia (kod inny niż 0 i 1) to failure i kod 2, pozostałe PR dalej przeliczane', async () => {
  const gh = f.fakeGitHub({ prs: prs(2) });
  const fake = fakeScan(gh, { 1: 2, 2: 127 });
  const r = await run(['reconcile'], { gh, deps: { runScan: fake.runScan } });
  assert.equal(r.code, 2);
  assert.deepEqual(gh.statuses.slice(2).map((s) => s.state), ['failure', 'failure']);
  assert.match(gh.statuses[2].description, /^błąd skanu \(HEAD /);
  assert.match(r.out, /scan\.sh: kod 2/);
  assert.match(r.out, /scan\.sh: kod 127/);
});

test('reconcile: null z narzędzia (zabity sygnałem) to błąd, nie sukces', async () => {
  const gh = f.fakeGitHub({ prs: prs(1) });
  const r = await run(['reconcile'], { gh, deps: { runScan: () => null } });
  assert.equal(r.code, 2);
  assert.deepEqual(gh.statuses.map((s) => s.state), ['pending', 'failure']);
});

test('reconcile: granica liczby przeliczanych PR (25), reszta zostaje pending z komunikatem', async () => {
  const gh = f.fakeGitHub({ prs: prs(27) });
  const fake = fakeScan(gh);
  const r = await run(['reconcile'], { gh, deps: { runScan: fake.runScan } });
  assert.equal(r.code, 0);
  assert.equal(fake.calls.length, 25);
  assert.equal(gh.statuses.filter((s) => s.state === 'pending').length, 27);
  assert.equal(gh.statuses.filter((s) => s.state === 'success').length, 25);
  assert.match(r.out, /limit przeliczania 25: 2 PR zostaje pending \(uruchom ponownie\)/);
  assert.match(r.out, /otwartych PR: 27, przeliczono: 25/);
});

test('reconcile: HEAD zmieniony w trakcie skanu to brak zapisu wyniku (zostaje pending)', async () => {
  const gh = f.fakeGitHub({ prs: prs(1) });
  const runScan = () => { gh.state.prs[1].head = NEW_HEAD; return 0; };
  const r = await run(['reconcile'], { gh, deps: { runScan } });
  assert.equal(r.code, 0);
  assert.deepEqual(gh.statuses.map((s) => s.state), ['pending']);
  assert.match(r.out, /HEAD zmienił się w trakcie biegu/);
});

test('reconcile: baza przesunięta w trakcie biegu to brak zapisu wyniku (zostaje pending)', async () => {
  const gh = f.fakeGitHub({ prs: prs(1) });
  const runScan = () => { gh.state.baseTip = h.fakeSha('newer-base'); return 0; };
  const r = await run(['reconcile'], { gh, deps: { runScan } });
  assert.equal(r.code, 0);
  assert.deepEqual(gh.statuses.map((s) => s.state), ['pending']);
  assert.match(r.out, new RegExp(`baza przesunęła się w trakcie biegu \\(${BASE.slice(0, 7)}\\)`));
});

test('reconcile: gałąź inna niż domyślna jest poza zakresem, bez zapisów', async () => {
  const gh = f.fakeGitHub({ prs: prs(2) });
  const r = await run(['reconcile'], { gh, env: { GITHUB_REF_NAME: 'feature' }, deps: { runScan: () => { throw new Error('nie powinno biec'); } } });
  assert.equal(r.code, 0);
  assert.deepEqual(gh.statuses, []);
  assert.match(r.out, /gałąź feature nie jest domyślną \(main\): poza zakresem/);
  const none = await run(['reconcile'], { gh, env: { GITHUB_REF_NAME: undefined } });
  assert.equal(none.code, 0);
  assert.match(none.out, /gałąź nie jest domyślną/);
});

test('reconcile: błąd zapisu pending nie daje sukcesu, kod 2, pozostałe PR obsłużone; błąd listy API to kod 2', async () => {
  const first = prs(2)[1].head;
  const failing = f.fakeGitHub({ prs: prs(2), hooks: { onSend: (method, p) => { if (p.endsWith(first)) throw new Error('odmowa'); } } });
  const fake = fakeScan(failing);
  const r = await run(['reconcile'], { gh: failing, deps: { runScan: fake.runScan } });
  assert.equal(r.code, 2);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(failing.statuses.map((s) => [s.sha, s.state]), [[failing.state.prs[2].head, 'pending'], [failing.state.prs[2].head, 'success']]);
  assert.match(r.out, /PR 1: nie ustawiono pending: .*odmowa/);
  const broken = f.fakeGitHub({ prs: prs(1), hooks: { onGet: (p) => { if (p.includes('pulls?state=open')) throw new Error('lista nie działa'); } } });
  const listing = await run(['reconcile'], { gh: broken, deps: { runScan: () => 0 } });
  assert.equal(listing.code, 2);
  assert.deepEqual(broken.statuses, []);
});

test('reconcile: zły GITHUB_SHA to kod 2 bez zapisów', async () => {
  const gh = f.fakeGitHub({ prs: prs(1) });
  const r = await run(['reconcile'], { gh, env: { GITHUB_SHA: 'abc' }, deps: { runScan: () => 0 } });
  assert.equal(r.code, 2);
  assert.deepEqual(gh.statuses, []);
});

test('reconcile: błąd odczytu HEAD w przeliczeniu zostawia pending i daje kod 2', async () => {
  const gh = f.fakeGitHub({ prs: prs(1), hooks: { onGet: (p, state) => { if (p === 'repos/o/r/pulls/1') state.prs[1].head = 'zly'; } } });
  const r = await run(['reconcile'], { gh, deps: { runScan: () => 0 } });
  assert.equal(r.code, 2);
  assert.deepEqual(gh.statuses.map((s) => s.state), ['pending']);
  assert.match(r.out, /PR 1: przeliczenie nie powiodło się, zostaje pending/);
});

// ---------------------------------------------------------------- wejście

test('main: zła komenda, brak komendy i dodatkowe argumenty to kod 2; brak repozytorium albo tokenu też', async () => {
  for (const argv of [[], ['nieznana'], ['start', 'extra'], ['constructor'], ['__proto__']]) {
    const r = await run(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.out, /użycie: scan_status\.js start \| report \| reconcile/);
  }
  const noRepo = await run(['start'], { env: { GITHUB_REPOSITORY: 'brak-ukosnika' } });
  assert.equal(noRepo.code, 2);
  assert.match(noRepo.out, /GITHUB_REPOSITORY: oczekiwano postaci wlasciciel\/repo/);
  const noToken = await run(['start'], { env: { GITHUB_TOKEN: '' } });
  assert.equal(noToken.code, 2);
  assert.match(noToken.out, /brak GITHUB_TOKEN/);
  assert.deepEqual(noToken.gh.statuses, []);
});

test('podsumowanie: nieudany zapis do GITHUB_STEP_SUMMARY nie przerywa kontroli', async () => {
  const r = await run(['start'], { env: { GITHUB_STEP_SUMMARY: path.join(h.REPO_ROOT, 'brak-katalogu', 'x', 'summary') } });
  assert.equal(r.code, 0);
  assert.match(r.out, /ERR nie zapisano podsumowania: /);
  const noSummary = await run(['start'], { env: { GITHUB_STEP_SUMMARY: '' } });
  assert.equal(noSummary.code, 0);
  assert.equal(noSummary.summary, null);
});

test('podsumowanie: znaki sterujące w komunikatach są oczyszczone', async () => {
  const r = await run(['reconcile'], { gh: f.fakeGitHub({ prs: prs(1) }), env: { GITHUB_REF_NAME: 'a\nb' } });
  assert.match(r.out, /gałąź a b nie jest domyślną/);
});

test('domyślne uruchomienie skanu: bash scan.sh z argumentami, dziedziczone wyjście, kod zakończenia procesu', () => {
  const calls = [];
  const spawn = (cmd, args, options) => { calls.push([cmd, args, options]); return { status: 42 }; };
  assert.equal(scan.spawnScan(['--all'], spawn), 42);
  assert.deepEqual(calls, [['bash', [path.join(h.REPO_ROOT, '.github', 'standard', 'secret-scan', 'scan.sh'), '--all'], { stdio: 'inherit', env: process.env }]]);
});

// ---------------------------------------------------------------- domknięcie mutantów: treść komunikatów i granice

const { spawnSync } = require('node:child_process');

const SCRIPT_PATH = path.join(h.REPO_ROOT, '.github', 'standard', 'secret-scan', 'scan_status.js');
const short = (sha) => sha.slice(0, 7);

test('komunikaty start i report: dokładne tytuły i linie', async () => {
  const started = await run(['start']);
  assert.equal(started.out, `## secret-scan PR 1: pending\n- HEAD ${short(HEAD)}, baza ${short(BASE)}`);
  assert.equal(started.summary, `## secret-scan PR 1: pending\n\n- HEAD ${short(HEAD)}, baza ${short(BASE)}\n\n`);
  const reported = await run(['report'], { env: REPORT_ENV });
  assert.equal(reported.out, `## secret-scan PR 1 (${short(HEAD)}): success\n- brak sekretów (HEAD ${short(HEAD)}, baza ${short(BASE)}, przebieg 4242)`);
  const failed = await run(['report'], { env: { ...REPORT_ENV, SCAN_RESULT: 'failure' } });
  assert.equal(failed.out, `## secret-scan PR 1 (${short(HEAD)}): failure\n- wykryto sekret albo błąd skanu (HEAD ${short(HEAD)}, baza ${short(BASE)}, przebieg 4242)`);
  const skipped = await run(['report'], { env: { ...REPORT_ENV, SCAN_RESULT: 'skipped' } });
  assert.equal(skipped.out, '## secret-scan PR 1\n- wynik skanu: skipped: status zostaje pending (nie jest sukcesem)');
  const badStart = await run(['report'], { env: { ...REPORT_ENV, START_RESULT: 'failure' } });
  assert.equal(badStart.out, '## secret-scan PR 1\n- job start: failure: wynik nie zapisany, status zostaje bez zmian (pending albo brak)');
});

test('report: stary report po przesunięciu bazy nie nadpisuje pending ani nowszego failure z reconcilera (success i failure)', async () => {
  for (const scanResult of ['success', 'failure']) {
    const gh = f.fakeGitHub({ prs: { 1: pr(HEAD) } });
    // reconciler po nowym pushu: najpierw pending na HEAD, potem wynik przeliczenia po nowej bazie
    gh.state.baseTip = h.fakeSha('newer-base');
    status.setStatus(gh.api, f.REPO, HEAD, CTX, 'pending', 'przeliczanie po zmianie bazy');
    status.setStatus(gh.api, f.REPO, HEAD, CTX, 'failure', 'wykryto sekret (po nowej bazie)');
    const before = states(gh);
    const r = await run(['report'], { env: { ...REPORT_ENV, SCAN_RESULT: scanResult }, gh });
    assert.equal(r.code, 0);
    assert.deepEqual(states(gh), before, 'spóźniony report starej bazy niczego nie zapisuje');
    assert.equal(r.out, `## secret-scan PR 1
- baza przesunęła się po starcie (${short(BASE)}): wynik nie zapisany, status zostaje bez zmian (pending albo wynik przeliczenia po zmianie bazy)`);
  }
});

test('report: błąd odczytu bazy to kod 2 i brak zapisu (nigdy success)', async () => {
  const gh = f.fakeGitHub({ prs: { 1: pr(HEAD) }, hooks: { onGet: (p) => { if (p.includes('git/ref/heads')) throw new Error('ref niedostępny'); } } });
  const r = await run(['report'], { env: REPORT_ENV, gh });
  assert.equal(r.code, 2);
  assert.deepEqual(gh.statuses, []);
});

test('report: HEAD zmieniony w trakcie biegu ma własny komunikat z tytułem', async () => {
  const gh = f.fakeGitHub({ prs: { 1: pr(NEW_HEAD) } });
  const r = await run(['report'], { env: REPORT_ENV, gh });
  assert.equal(r.out, `## secret-scan PR 1\n- HEAD zmienił się w trakcie biegu (${short(HEAD)} na ${short(NEW_HEAD)}): wynik nie zapisany`);
});

test('report i reconcile: błędne SHA wskazują nazwę zmiennej, RUN_ID tylko cyfry w całości', async () => {
  const cases = [[{ HEAD_SHA: 'abc' }, /HEAD_SHA: oczekiwano pełnego SHA/], [{ BASE_SHA: 'abc' }, /BASE_SHA: oczekiwano pełnego SHA/],
    [{ RUN_ID: 'x1' }, /RUN_ID: oczekiwano numeru przebiegu/], [{ RUN_ID: '12ab' }, /RUN_ID: oczekiwano numeru przebiegu/],
    [{ RUN_ID: 'ab12' }, /RUN_ID: oczekiwano numeru przebiegu/], [{ RUN_ID: undefined }, /RUN_ID: oczekiwano numeru przebiegu/]];
  for (const [patch, pattern] of cases) {
    const r = await run(['report'], { env: { ...REPORT_ENV, ...patch } });
    assert.equal(r.code, 2);
    assert.match(r.out, pattern);
  }
  const reconcile = await run(['reconcile'], { env: { GITHUB_SHA: 'abc' } });
  assert.equal(reconcile.code, 2);
  assert.match(reconcile.out, /GITHUB_SHA: oczekiwano pełnego SHA/);
});

test('repozytorium: tylko wlasciciel/nazwa w całości; przerwanie ma tytuł', async () => {
  const seen = [];
  const api = { get: (url) => { seen.push(url); throw new Error('stop'); }, send: () => { throw new Error('stop'); } };
  for (const good of ['CityCouriers/repo-standard', 'ab/cd', 'a.b_c-d/e.f_g-h']) {
    const r = await run(['start'], { env: { GITHUB_REPOSITORY: good }, deps: { api } });
    assert.match(r.out, /Error: stop/, good);
    assert.doesNotMatch(r.out, /GITHUB_REPOSITORY/, good);
  }
  for (const bad of ['x/y/z', ' a/b', 'a/b ', 'a/', '/b', 'ab', 'a b/c', '']) {
    const r = await run(['start'], { env: { GITHUB_REPOSITORY: bad }, deps: { api } });
    assert.equal(r.code, 2, bad);
    assert.match(r.out, /^## secret-scan: przerwano\n- DriftError: GITHUB_REPOSITORY: oczekiwano postaci wlasciciel\/repo/, bad);
  }
});

test('podsumowanie: bez GITHUB_STEP_SUMMARY nie ma próby zapisu, z nim jest dokładna treść', async () => {
  const none = await run(['start'], { env: { GITHUB_STEP_SUMMARY: undefined } });
  assert.doesNotMatch(none.out, /nie zapisano podsumowania/);
  const empty = await run(['start'], { env: { GITHUB_STEP_SUMMARY: '' } });
  assert.doesNotMatch(empty.out, /nie zapisano podsumowania/);
});

test('reconcile: dokładne komunikaty, wiersz limitu tylko przy pominiętych PR', async () => {
  const gh = f.fakeGitHub({ prs: prs(2) });
  const fake = fakeScan(gh, { 2: 1 });
  const r = await run(['reconcile'], { gh, deps: { runScan: fake.runScan } });
  assert.equal(r.code, 0);
  assert.ok(!/limit przeliczania/.test(r.out));
  assert.ok(r.out.includes(`## secret-scan PR 1 (${short(h.fakeSha('ss1'))}): success\n- scan.sh: kod 0`));
  assert.ok(r.out.includes(`## secret-scan PR 2 (${short(h.fakeSha('ss2'))}): failure\n- scan.sh: kod 1`));
  assert.ok(r.out.endsWith(`## secret-scan reconcile (${short(BASE)})\n- otwartych PR: 2, przeliczono: 2`), r.out);
});

test('podsumowanie: wiele linii jest łączonych bez separatora poza znakiem nowej linii', async () => {
  const gh = f.fakeGitHub({ prs: prs(26) });
  const r = await run(['reconcile'], { gh, deps: { runScan: () => 0 } });
  assert.ok(r.summary.endsWith(`## secret-scan reconcile (${short(BASE)})\n\n- limit przeliczania 25: 1 PR zostaje pending (uruchom ponownie)\n- otwartych PR: 26, przeliczono: 25\n\n`), r.summary.slice(-300));
});

test('reconcile: błąd skanera ma linię z kodem; zmieniony HEAD i przesunięta baza mają tytuły', async () => {
  const bad = await run(['reconcile'], { gh: f.fakeGitHub({ prs: prs(1) }), deps: { runScan: () => 7 } });
  assert.equal(bad.code, 2);
  assert.ok(bad.out.includes(`## secret-scan PR 1 (${short(h.fakeSha('ss1'))}): failure\n- scan.sh: kod 7`));
  const changed = f.fakeGitHub({ prs: prs(1) });
  const head = await run(['reconcile'], { gh: changed, deps: { runScan: () => { changed.state.prs[1].head = NEW_HEAD; return 0; } } });
  assert.ok(head.out.includes(`## secret-scan PR 1\n- HEAD zmienił się w trakcie biegu (${short(h.fakeSha('ss1'))} na ${short(NEW_HEAD)}): wynik nie zapisany`));
  const moved = f.fakeGitHub({ prs: prs(1) });
  const base = await run(['reconcile'], { gh: moved, deps: { runScan: () => { moved.state.baseTip = h.fakeSha('newer-base'); return 0; } } });
  assert.ok(base.out.includes(`## secret-scan PR 1\n- baza przesunęła się w trakcie biegu (${short(BASE)}): wynik nie zapisany, status zostaje pending`));
});

test('reconcile: gałąź inna niż domyślna ma tytuł push i pełną treść', async () => {
  const r = await run(['reconcile'], { gh: f.fakeGitHub({ prs: prs(1) }), env: { GITHUB_REF_NAME: 'dev' } });
  assert.equal(r.out, '## secret-scan push\n- gałąź dev nie jest domyślną (main): poza zakresem');
});

test('uruchomienie jako program: błąd środowiska to kod 2 z tytułem; jako moduł nic nie uruchamia', () => {
  // Środowisko bez zmiennych Actions (w CI byłyby ustawione), ale z resztą (narzędzia mutacyjne przekazują zmienne przez środowisko).
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GITHUB_|GH_|PR_NUMBER$|HEAD_SHA$|BASE_SHA$|RUN_ID$|START_RESULT$|SCAN_RESULT$)/.test(key)));
  const asProgram = spawnSync(process.execPath, [SCRIPT_PATH, 'start'], { encoding: 'utf8', env });
  assert.equal(asProgram.status, 2);
  assert.match(asProgram.stdout, /^## secret-scan: przerwano\n- DriftError: GITHUB_REPOSITORY: oczekiwano postaci wlasciciel\/repo/);
  const asModule = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(SCRIPT_PATH)})`], { encoding: 'utf8', env });
  assert.equal(asModule.status, 0);
  assert.equal(asModule.stdout, '');
});
