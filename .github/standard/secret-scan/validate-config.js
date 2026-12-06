'use strict';
// Walidacja lokalnej konfiguracji skanu sekretów (`.gitleaks.toml`, `.gitleaksignore`) jako LISTY DOZWOLONYCH
// konstrukcji: wszystko spoza listy to kod 2 i skan się nie zaczyna (fail-closed). To minimalny skaner linii, nie
// parser TOML (Node nie ma wbudowanego modułu TOML, zależności są zakazane). Konfiguracja jest czytana z domyślnej
// gałęzi (zaufana), nigdy z HEAD PR.
//
//   node validate-config.js [katalog]    (domyślnie katalog bieżący)
//
// Kody wyjścia: 0 poprawne albo brak plików, 2 niedozwolona konstrukcja albo błąd odczytu.

const fs = require('node:fs');
const path = require('node:path');

const TOML_FILE = '.gitleaks.toml';
const IGNORE_FILE = '.gitleaksignore';

const COMMENT = /^\s*#/;
const DESCRIPTION = /^description = ("[^"\\]*"|'[^']*')$/;
const TITLE = /^title = ("[^"\\]*"|'[^']*')$/;
const PATH_ENTRY = /^\s*'\^((?:[A-Za-z0-9_-]|\\\.|\/)+)\$',?$/;
const COMMIT_ENTRY = /^\s*'([0-9a-f]{40})',?$/;
const ARRAY_END = /^\s*\]$/;
const FINGERPRINT = /^[0-9a-f]{40}:[^:\s]+:[A-Za-z0-9_.-]+:[0-9]+$/;

/** Ścieżka z wpisu `paths`: dokładna, bez pustych segmentów, `.` i `..`. */
function pathProblem(literal) {
  const plain = literal.replace(/\\\./g, '.');
  if (plain.startsWith('/') || plain.endsWith('/')) return 'ścieżka musi wskazywać plik (bez początkowego i końcowego `/`)';
  if (plain.split('/').some((part) => part === '' || part === '.' || part === '..')) return 'niedozwolony segment ścieżki';
  return null;
}

/** Kontrola jednego wpisu wg nazwy tablicy (`paths` albo `commits`); nieznana nazwa to błąd programu, nie „poprawne". */
const ENTRY_CHECK = {
  commits: (line) => (COMMIT_ENTRY.test(line) ? null : 'oczekiwano pełnego SHA commitu w apostrofach'),
  paths: (line) => {
    const match = PATH_ENTRY.exec(line);
    if (match === null) return 'oczekiwano dokładnej ścieżki pliku w postaci \'^sciezka\\.rozszerzenie$\'';
    return pathProblem(match[1]);
  },
};

/** Kontrola wpisu w tablicy `paths` albo `commits`; zwraca opis problemu albo null. */
function entryProblem(array, line, prevComment) {
  if (!prevComment) return 'wpis bez komentarza uzasadnienia w poprzedniej linii';
  return ENTRY_CHECK[array](line);
}

/** Linia poza tablicą: zwraca { section, array, problem } po jej interpretacji. */
function plainLine(state, line) {
  if (line === '[extend]') {
    return { section: 'extend', array: null, problem: state.extendSeen ? 'powtórzony blok [extend]' : null, extend: true };
  }
  if (line === '[[allowlists]]') return { section: 'allowlists', array: null, problem: null };
  if (state.section === 'extend' && line === 'useDefault = true') return { section: 'extend', array: null, problem: null, useDefault: true };
  if (state.section === null && TITLE.test(line)) return { section: null, array: null, problem: null };
  if (state.section === 'allowlists') {
    if (DESCRIPTION.test(line)) return { section: 'allowlists', array: null, problem: null };
    if (line === 'paths = [') return { section: 'allowlists', array: 'paths', problem: null };
    if (line === 'commits = [') return { section: 'allowlists', array: 'commits', problem: null };
  }
  return { section: state.section, array: null, problem: 'niedozwolona konstrukcja' };
}

/** Problemy w treści `.gitleaks.toml` (lista napisów z numerem linii); pusta lista to konfiguracja poprawna. */
function validateToml(text) {
  const problems = [];
  const state = { section: null, array: null, extendSeen: false, useDefault: false };
  // Blok [[allowlists]] bez wpisu w `paths` albo `commits` (np. samo `description`) nie jest dozwolony (AC-5): wyciszałby
  // wszystko albo nic, zależnie od wersji gitleaksa, a kontrakt wymaga zawężenia do pliku albo commitu.
  let block = null; // { line, hasEntry } bieżącego bloku [[allowlists]]
  const closeBlock = () => {
    if (block !== null && !block.hasEntry) problems.push(`${TOML_FILE}:${block.line}: blok [[allowlists]] bez wpisu w paths albo commits`);
    block = null;
  };
  let prevComment; // przed pierwszą linią nie ma poprzedniej (wpis tablicy nie może być pierwszą linią)
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const where = `${TOML_FILE}:${index + 1}`;
    const isComment = COMMENT.test(line);
    if (state.array !== null && !isComment) {
      if (ARRAY_END.test(line)) {
        state.array = null;
      } else {
        block.hasEntry = true; // tablica jest aktywna tylko w bloku [[allowlists]]
        const problem = entryProblem(state.array, line, prevComment);
        if (problem !== null) problems.push(`${where}: ${problem}`);
      }
    } else if (!isComment && line.trim() !== '') {
      const next = plainLine(state, line);
      if (line === '[[allowlists]]') {
        closeBlock();
        block = { line: index + 1, hasEntry: false };
      }
      if (next.problem !== null) problems.push(`${where}: ${next.problem}`);
      state.section = next.section;
      state.array = next.array;
      state.extendSeen = state.extendSeen || next.extend === true;
      state.useDefault = state.useDefault || next.useDefault === true;
    }
    prevComment = isComment;
  });
  closeBlock();
  if (state.array !== null) problems.push(`${TOML_FILE}: niedomknięta tablica`);
  if (!state.extendSeen || !state.useDefault) problems.push(`${TOML_FILE}: wymagany blok [extend] z useDefault = true`);
  return problems;
}

/** Problemy w treści `.gitleaksignore`: komentarz, pusta linia albo odcisk z komentarzem w poprzedniej linii. */
function validateIgnore(text) {
  const problems = [];
  let prevComment = false;
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const where = `${IGNORE_FILE}:${index + 1}`;
    const isComment = COMMENT.test(line);
    if (!isComment && line.trim() !== '') {
      if (!FINGERPRINT.test(line)) problems.push(`${where}: oczekiwano odcisku pelne-sha:plik:regula:numer`);
      else if (!prevComment) problems.push(`${where}: odcisk bez komentarza uzasadnienia w poprzedniej linii`);
    }
    prevComment = isComment;
  });
  return problems;
}

/** Plik z katalogu: { text } albo { missing: true } albo { problem }; tylko zwykły plik (nie dowiązanie, nie katalog). */
function readPlain(root, name, fsApi) {
  const file = path.join(root, name);
  let stat;
  try {
    stat = fsApi.lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return { missing: true };
    return { problem: `${name}: ${error.code}` };
  }
  if (!stat.isFile()) return { problem: `${name}: nie jest zwykłym plikiem` };
  try {
    return { text: fsApi.readFileSync(file, 'utf8') };
  } catch (error) {
    return { problem: `${name}: ${error.code}` };
  }
}

/** Walidacja obu plików w katalogu; brak pliku jest dozwolony. */
function validateRoot(root, fsApi = fs) {
  const problems = [];
  for (const [name, validate] of [[TOML_FILE, validateToml], [IGNORE_FILE, validateIgnore]]) {
    const read = readPlain(root, name, fsApi);
    if (read.problem !== undefined) problems.push(read.problem);
    else if (!read.missing) problems.push(...validate(read.text));
  }
  return problems;
}

/** Punkt wejścia (też dla testów): zwraca kod wyjścia; `out` zbiera komunikaty. */
function main(argv, out = console) {
  if (argv.length > 1) {
    out.error('użycie: validate-config.js [katalog]');
    return 2;
  }
  const problems = validateRoot(argv.length === 0 ? process.cwd() : argv[0]);
  for (const problem of problems) out.error(problem);
  if (problems.length === 0) {
    out.log('konfiguracja skanu sekretów poprawna');
    return 0;
  }
  return 2;
}

module.exports = { validateToml, validateIgnore, validateRoot, main };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
