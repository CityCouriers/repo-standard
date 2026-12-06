'use strict';
// Jawny commit status `secret-scan-head` dla skanu sekretów (workflow `secret-scan.yml`). Kod z domyślnej gałęzi;
// HEAD PR jest wyłącznie danymi (skan robi `scan.sh`). Status zapisuje wspólny moduł `../drift/commit_status.js`:
// HEAD czytany przez API (nie ze zdarzenia), `pending` na starcie, ponowny odczyt HEAD przed zapisem wyniku.
//
//   node scan_status.js start      (job `start`: pending na HEAD PR; wyjścia `head` i `base` do GITHUB_OUTPUT)
//   node scan_status.js report     (job `report`: wynik skanu na HEAD PR; tylko `success` i `failure`)
//   node scan_status.js reconcile  (push na domyślną gałąź: pending na otwartych PR, potem ponowny skan pary)
//
// Kody wyjścia: 0 poprawnie, 2 błąd działania (nigdy „sukces" statusu przy błędzie). Zmienne: GITHUB_REPOSITORY,
// GITHUB_TOKEN i GH_TOKEN (ten sam token), GITHUB_SHA (czubek bazy), PR_NUMBER i GITHUB_OUTPUT (`start`),
// PR_NUMBER, HEAD_SHA, BASE_SHA, START_RESULT, SCAN_RESULT i RUN_ID (`report`), GITHUB_REF_NAME (`reconcile`).

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const core = require('../drift/drift_core');
const { DriftError, makeApi } = require('../drift/drift_api');
const status = require('../drift/commit_status');

const CONTEXT = 'secret-scan-head';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SCAN_SCRIPT = path.join(__dirname, 'scan.sh');
const short = (sha) => String(sha).slice(0, 7);

function report(title, lines, env) {
  const clean = lines.map((line) => core.sanitize(line, 400));
  console.log(`## ${core.sanitize(title)}`);
  for (const line of clean) console.log(`- ${line}`);
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `## ${core.sanitize(title)}\n\n${clean.map((line) => `- ${line}\n`).join('')}\n`);
    } catch (error) {
      console.error(`nie zapisano podsumowania: ${core.sanitize(error.message)}`);
    }
  }
}

function prNumber(env) {
  const number = Number(env.PR_NUMBER);
  if (!Number.isSafeInteger(number) || number < 1 || String(number) !== env.PR_NUMBER) throw new DriftError('PR_NUMBER: oczekiwano numeru PR');
  return number;
}

/** Uruchamia `scan.sh` z dziedziczonym wyjściem; zwraca kod zakończenia (null, gdy proces zabity sygnałem). */
function spawnScan(args, spawn = childProcess.spawnSync) {
  return spawn('bash', [SCAN_SCRIPT, ...args], { stdio: 'inherit', env: process.env }).status;
}

function context(env, deps) {
  const repo = env.GITHUB_REPOSITORY;
  if (!REPO.test(repo)) throw new DriftError('GITHUB_REPOSITORY: oczekiwano postaci wlasciciel/repo');
  if (!env.GITHUB_TOKEN) throw new DriftError('brak GITHUB_TOKEN');
  return {
    repo,
    env,
    api: deps.api || makeApi(),
    runScan: deps.runScan || spawnScan,
  };
}

// ---------------------------------------------------------------- start

/** Job `start`: odczyt HEAD PR przez API, `pending` na tym SHA, wyjścia `head` i `base` (SHA bazy = czubek domyślnej gałęzi). */
async function runStart(ctx) {
  const number = prNumber(ctx.env);
  const base = status.validSha(ctx.env.GITHUB_SHA, 'GITHUB_SHA');
  if (!ctx.env.GITHUB_OUTPUT) throw new DriftError('brak GITHUB_OUTPUT');
  const head = status.readPrHead(ctx.api, ctx.repo, number);
  status.setStatus(ctx.api, ctx.repo, head, CONTEXT, 'pending', `skan w toku (HEAD ${short(head)}, baza ${short(base)})`);
  fs.appendFileSync(ctx.env.GITHUB_OUTPUT, `head=${head}\nbase=${base}\n`);
  report(`secret-scan PR ${number}: pending`, [`HEAD ${short(head)}, baza ${short(base)}`], ctx.env);
  return 0;
}

// ---------------------------------------------------------------- report

/** Stan statusu dla wyniku jobu `scan`; null = nic nie zapisujemy (anulowany, pominięty: status zostaje pending). */
function stateFor(scanResult) {
  if (scanResult === 'success') return 'success';
  if (scanResult === 'failure') return 'failure';
  return null;
}

/** Job `report`: wynik skanu na HEAD ze `start`, ponowny odczyt HEAD przed zapisem. */
async function runReport(ctx) {
  const number = prNumber(ctx.env);
  if (ctx.env.START_RESULT !== 'success') {
    report(`secret-scan PR ${number}`, [`job start: ${core.sanitize(ctx.env.START_RESULT || 'brak', 30)}: wynik nie zapisany, status zostaje bez zmian (pending albo brak)`], ctx.env);
    return 2;
  }
  const head = status.validSha(ctx.env.HEAD_SHA, 'HEAD_SHA');
  const base = status.validSha(ctx.env.BASE_SHA, 'BASE_SHA');
  const runId = /^[0-9]+$/.test(ctx.env.RUN_ID) ? ctx.env.RUN_ID : null;
  if (runId === null) throw new DriftError('RUN_ID: oczekiwano numeru przebiegu');
  const state = stateFor(ctx.env.SCAN_RESULT);
  if (state === null) {
    report(`secret-scan PR ${number}`, [`wynik skanu: ${core.sanitize(ctx.env.SCAN_RESULT || 'brak', 30)}: status zostaje pending (nie jest sukcesem)`], ctx.env);
    return 0;
  }
  const description = state === 'success'
    ? `brak sekretów (HEAD ${short(head)}, baza ${short(base)}, przebieg ${runId})`
    : `wykryto sekret albo błąd skanu (HEAD ${short(head)}, baza ${short(base)}, przebieg ${runId})`;
  const outcome = await status.guardedResult(ctx.api, ctx.repo, number, head, CONTEXT, async () => ({ state, description, code: 0 }), { isCurrent: () => baseIsCurrent(ctx, base) });
  if (outcome.stale) {
    report(`secret-scan PR ${number}`, [`baza przesunęła się po starcie (${short(base)}): wynik nie zapisany, status zostaje bez zmian (pending albo wynik przeliczenia po zmianie bazy)`], ctx.env);
    return 0;
  }
  if (!outcome.written) {
    report(`secret-scan PR ${number}`, [`HEAD zmienił się w trakcie biegu (${short(head)} na ${short(outcome.current)}): wynik nie zapisany`], ctx.env);
    return 0;
  }
  report(`secret-scan PR ${number} (${short(head)}): ${state}`, [description], ctx.env);
  return 0;
}

// ---------------------------------------------------------------- reconciler

/** Czy czubek domyślnej gałęzi nadal jest podanym SHA bazy (dla `report`: BASE_SHA ze `start`, dla reconcilera: GITHUB_SHA). */
function baseIsCurrent(ctx, base) {
  const info = ctx.api.get(`repos/${ctx.repo}`);
  const tip = ctx.api.get(`repos/${ctx.repo}/git/ref/heads/${encodeURIComponent(info.default_branch)}`);
  return tip.object.sha === base;
}

/** Ponowny skan pary (HEAD PR, nowa baza): `scan.sh` zwraca 0 czysto, 1 sekret, inny kod to błąd (status `failure`, kod 2). */
async function recomputePr(ctx, number, base) {
  const head = status.readPrHead(ctx.api, ctx.repo, number);
  const compute = async () => {
    const rc = ctx.runScan(['--pr', String(number), '--base', base, '--head', head]);
    if (rc === 0) return { state: 'success', description: `brak sekretów (HEAD ${short(head)}, baza ${short(base)})`, lines: ['scan.sh: kod 0'], code: 0 };
    if (rc === 1) return { state: 'failure', description: `wykryto sekret (HEAD ${short(head)}, baza ${short(base)})`, lines: ['scan.sh: kod 1'], code: 0 };
    return { state: 'failure', description: `błąd skanu (HEAD ${short(head)}, baza ${short(base)})`, lines: [`scan.sh: kod ${rc}`], code: 2 };
  };
  const outcome = await status.guardedResult(ctx.api, ctx.repo, number, head, CONTEXT, compute, { isCurrent: () => baseIsCurrent(ctx, base) });
  if (outcome.stale) report(`secret-scan PR ${number}`, [`baza przesunęła się w trakcie biegu (${short(base)}): wynik nie zapisany, status zostaje pending`], ctx.env);
  else if (!outcome.written) report(`secret-scan PR ${number}`, [`HEAD zmienił się w trakcie biegu (${short(head)} na ${short(outcome.current)}): wynik nie zapisany`], ctx.env);
  else report(`secret-scan PR ${number} (${short(head)}): ${outcome.result.state}`, outcome.result.lines, ctx.env);
  return outcome.result.code;
}

/** Reconciler po `push` na domyślną gałąź: (1) pending na HEAD otwartych PR, (2) ponowny skan do MAX_RECALC PR. */
async function runReconcile(ctx) {
  const base = status.validSha(ctx.env.GITHUB_SHA, 'GITHUB_SHA');
  const info = ctx.api.get(`repos/${ctx.repo}`);
  if (ctx.env.GITHUB_REF_NAME !== info.default_branch) {
    report('secret-scan push', [`gałąź ${core.sanitize(ctx.env.GITHUB_REF_NAME || '', 100)} nie jest domyślną (${info.default_branch}): poza zakresem`], ctx.env);
    return 0;
  }
  const outcome = await status.reconcileOpenPrs(ctx.api, ctx.repo, info.default_branch, CONTEXT,
    `przeliczanie po zmianie bazy ${short(base)}`, (number) => recomputePr(ctx, number, base));
  const lines = [...outcome.lines];
  if (outcome.skipped > 0) lines.push(`limit przeliczania ${core.MAX_RECALC}: ${outcome.skipped} PR zostaje pending (uruchom ponownie)`);
  lines.push(`otwartych PR: ${outcome.open}, przeliczono: ${outcome.recomputed}`);
  report(`secret-scan reconcile (${short(base)})`, lines, ctx.env);
  return outcome.code;
}

const COMMANDS = { start: runStart, report: runReport, reconcile: runReconcile };

/** Punkt wejścia (też dla testów): `deps` = { api, runScan }. Zwraca kod wyjścia. */
async function main(argv, env = process.env, deps = {}) {
  try {
    if (argv.length !== 1 || !Object.prototype.hasOwnProperty.call(COMMANDS, argv[0])) throw new DriftError('użycie: scan_status.js start | report | reconcile');
    return await COMMANDS[argv[0]](context(env, deps));
  } catch (error) {
    report('secret-scan: przerwano', [`${error.name}: ${error.message}`], env);
    return 2;
  }
}

module.exports = { CONTEXT, stateFor, spawnScan, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
