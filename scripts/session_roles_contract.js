'use strict';
// Kontrakt kart ról sesji stałych (`.github/agents/session-roles/`) i plików wejściowych (`CLAUDE.md`, `AGENTS.md`).
// Narzędzie tego repozytorium, nie jest kopiowane do konsumentów (poza manifestem).
//
// Sprawdza wyłącznie to, co czyta mechanizm lokalny i człowiek: nazwa pliku = rola, nagłówek, limit znaków,
// sekcje, brak półpauz, brak ścieżek lokalnych i odnośników do prywatnych zasobów, istnienie plików, do których
// karta odsyła. Dane wyłącznie syntetyczne.

const fs = require('node:fs');
const path = require('node:path');

const CARDS_DIR = '.github/agents/session-roles';
const README = 'README.md';
const ENTRY_FILES = ['CLAUDE.md', 'AGENTS.md'];
const ROLE_PREFIX = 'rs-';
const ROLES = ['rs-koordynator', 'rs-kolejka-zgloszen', 'rs-kolejka-pr'];
const REPO = 'CityCouriers/repo-standard';
const MAX_CARD_CHARS = 4500;
const MAX_ENTRY_CHARS = 3000;
const FRONT_LINES = 14;
const SECTIONS = ['Robisz', 'Nie robisz', 'Po wstrzyknięciu karty', 'Stan i restart'];
const FORBIDDEN_DASHES = new Set(['–', '—', '―', '−', '‒']);

// Wzorce zapisane tak, żeby ich definicje nie pasowały do skanu prywatności tego repozytorium.
// Wyszukiwanie podłańcucha: kwantyfikatory `+` na końcu byłyby zbędne, więc ich nie ma.
const LEAKS = [
  ['ścieżka lokalna Windows', /[A-Za-z]:[\\/](Users|Projekty|Temp|Documents)/i],
  ['katalog domowy', /(^|[^A-Za-z0-9_.-])\/(home|Users)\//],
  ['zmienna profilu', /%[A-Za-z]+%|~[\\/]\./],
  ['adres internetowy', /https?:\/\//i],
  ['odnośnik do zgłoszenia innego repozytorium', /[A-Za-z0-9_.-]\/[A-Za-z0-9_.-]+#\d/],
  ['numer zgłoszenia', /(^|[^A-Za-z0-9_])#\d/],
  ['adres e-mail', /[A-Za-z0-9._%+-]@[A-Za-z0-9.-]+\.[A-Za-z]/],
];
// Nazwa organizacji w odnośniku do innego repozytorium niż to. Kropka kończąca zdanie nie należy do nazwy;
// `repo-standard.git` albo `repo-standard-x` to już inne nazwy.
const OTHER_REPO = /CityCouriers\/(?!repo-standard(?![A-Za-z0-9_-]|\.[A-Za-z0-9_-]))[A-Za-z0-9_.-]/;

/** Wartość pola nagłówka w pierwszych 14 liniach (jak czyta ją mechanizm lokalny); null, gdy brak. */
function frontField(text, key) {
  const line = text.split(/\r?\n/).slice(0, FRONT_LINES).find((candidate) => candidate.startsWith(`${key}: `));
  return line === undefined ? null : line.slice(key.length + 2).trim();
}

/** Znaki zabronione i ujawnienia, wspólne dla każdego pliku objętego kontraktem. */
function textFindings(name, text) {
  const findings = [];
  const add = (message) => findings.push(`${name}: ${message}`);
  if (text.includes('\r')) add('bajt CR (wymagane końce linii LF)');
  const dashes = [...new Set([...text].filter((ch) => FORBIDDEN_DASHES.has(ch)))].map((ch) => `U+${ch.codePointAt(0).toString(16)}`);
  if (dashes.length) add(`półpauza albo pauza: ${dashes.join(', ')}`);
  for (const [label, pattern] of LEAKS) if (pattern.test(text)) add(`${label}`);
  if (OTHER_REPO.test(text)) add('odwołanie do innego repozytorium organizacji');
  return findings;
}

/** Fragmenty w grawisach wyglądające na ścieżkę albo nazwę pliku repozytorium. */
function pathReferences(text) {
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);
  return spans.filter((span) => /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*\/?$/.test(span) && (span.includes('/') || /\.(md|json|js|yml)$/.test(span)));
}

/** Nagłówki drugiego poziomu (`## ...`) w kolejności wystąpienia. */
function sectionTitles(text) {
  return text.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3));
}

/** Treść sekcji drugiego poziomu: do następnego `## `; null, gdy sekcji nie ma. */
function sectionBody(text, title) {
  const lines = text.split('\n');
  const start = lines.indexOf(`## ${title}`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

/** Naruszenia kontraktu jednej karty (`file` to nazwa pliku z rozszerzeniem); pusta lista oznacza zgodność. */
function cardFindings(file, text) {
  const name = `${CARDS_DIR}/${file}`;
  const findings = textFindings(name, text);
  const add = (message) => findings.push(`${name}: ${message}`);
  const role = file.replace(/\.md$/, '');
  if (!role.startsWith(ROLE_PREFIX)) add(`nazwa pliku musi zaczynać się od ${ROLE_PREFIX}`);
  if (text.length > MAX_CARD_CHARS) add(`dłuższa niż ${MAX_CARD_CHARS} znaków (jest ${text.length})`);
  if (!text.startsWith('---\n')) add('brak nagłówka (front matter) na początku');
  if (frontField(text, 'role') !== role) add('pole role niezgodne z nazwą pliku');
  if (frontField(text, 'repo') !== REPO) add(`pole repo musi być dokładnie ${REPO}`);
  if (frontField(text, 'type') !== 'role-card') add('pole type musi być dokładnie role-card');
  for (const key of ['name', 'description']) {
    const value = frontField(text, key);
    if (!value) add(`brak pola ${key}`);
    // W skalarze YAML bez cudzysłowu „: ” jest niedozwolone.
    else if (value.includes(': ') && !/^["']/.test(value)) add(`wartość ${key} zawiera „: ” bez cudzysłowu`);
  }
  const titles = sectionTitles(text);
  for (const title of SECTIONS) {
    const count = titles.filter((candidate) => candidate === title).length;
    if (count !== 1) add(`sekcja „${title}” musi wystąpić dokładnie raz (jest ${count})`);
    else if (!/\S/.test(sectionBody(text, title))) add(`sekcja „${title}” jest pusta`);
  }
  const order = titles.filter((title) => SECTIONS.includes(title));
  if (order.length === SECTIONS.length && order.join('|') !== SECTIONS.join('|')) add(`sekcje muszą występować w kolejności: ${SECTIONS.join(', ')}`);
  for (const title of ['Robisz', 'Nie robisz']) {
    const body = sectionBody(text, title);
    if (body !== null && !/^- \S/m.test(body)) add(`sekcja „${title}” musi mieć co najmniej jedną pozycję listy`);
  }
  return findings;
}

/** Naruszenia kontraktu pliku wejściowego albo README kart. */
function plainFindings(name, text, maxChars = Infinity) {
  const findings = textFindings(name, text);
  if (text.length > maxChars) findings.push(`${name}: dłuższy niż ${maxChars} znaków (jest ${text.length})`);
  return findings;
}

/** Odnośniki w grawisach, które nie wskazują istniejącego pliku ani katalogu (względem korzenia i, gdy podano, katalogu `dir`). */
function brokenReferences(root, name, text, dir) {
  const bases = dir === undefined ? [root] : [root, path.join(root, ...dir.split('/'))];
  return pathReferences(text)
    .filter((ref) => !bases.some((base) => fs.existsSync(path.join(base, ...ref.split('/')))))
    .map((ref) => `${name}: odnośnik do nieistniejącego pliku \`${ref}\``);
}

/**
 * Sprawdza karty, README kart i pliki wejściowe repozytorium. Zwraca { findings };
 * rzuca Error przy błędzie działania (brak katalogu kart, nieczytelny plik).
 */
function checkRoot(root) {
  let items;
  try {
    items = fs.readdirSync(path.join(root, ...CARDS_DIR.split('/')), { withFileTypes: true });
  } catch (error) {
    throw new Error(`${CARDS_DIR}: nie można odczytać katalogu (${error.code})`);
  }
  const read = (rel) => {
    try {
      return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
    } catch (error) {
      throw new Error(`${rel}: nie można odczytać pliku (${error.code})`);
    }
  };
  const findings = [];
  const files = items.filter((item) => item.isFile()).map((item) => item.name);
  for (const item of items) if (!item.isFile()) findings.push(`${CARDS_DIR}/${item.name}: w katalogu kart dozwolone są wyłącznie pliki`);
  // Mechanizm lokalny traktuje każdy `.md` poza README jako kartę.
  const cards = files.filter((file) => file.endsWith('.md') && file !== README);
  for (const role of ROLES) if (!cards.includes(`${role}.md`)) findings.push(`${CARDS_DIR}/${role}.md: brak karty roli`);
  for (const file of files) if (!file.endsWith('.md')) findings.push(`${CARDS_DIR}/${file}: w katalogu kart dozwolone są wyłącznie pliki .md`);
  for (const file of cards) {
    const rel = `${CARDS_DIR}/${file}`;
    const text = read(rel);
    findings.push(...cardFindings(file, text), ...brokenReferences(root, rel, text, CARDS_DIR));
  }
  if (!files.includes(README)) {
    findings.push(`${CARDS_DIR}/${README}: brak pliku`);
  } else {
    const rel = `${CARDS_DIR}/${README}`;
    const text = read(rel);
    findings.push(...plainFindings(rel, text), ...brokenReferences(root, rel, text, CARDS_DIR));
  }
  for (const entry of ENTRY_FILES) {
    if (!fs.existsSync(path.join(root, entry))) {
      findings.push(`${entry}: brak pliku`);
      continue;
    }
    const text = read(entry);
    findings.push(...plainFindings(entry, text, MAX_ENTRY_CHARS), ...brokenReferences(root, entry, text));
  }
  return { findings };
}

module.exports = {
  CARDS_DIR, ROLES, REPO, MAX_CARD_CHARS, MAX_ENTRY_CHARS, SECTIONS,
  cardFindings, plainFindings, brokenReferences, checkRoot, frontField, pathReferences, sectionBody, textFindings,
};
