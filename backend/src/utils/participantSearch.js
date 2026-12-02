'use strict';

const UNICODE_DASHES = /[\u2010\u2011\u2012\u2013\u2014\u2212]/g;
const COMBINING_MARKS = /[\u0300-\u036f]/g;

function foldText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(UNICODE_DASHES, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function compactIdentifier(value) {
  return foldText(value).replace(/[^a-z0-9]/g, '');
}

function searchTokens(rawQuery) {
  const folded = foldText(rawQuery);
  if (!folded) return [];
  return folded
    .split(/[\s,;/]+/)
    .map(token => token.replace(/^['".()]+|['".()]+$/g, ''))
    .filter(Boolean);
}

function extractStudentNumber(person) {
  if (!person || typeof person !== 'object') return '';
  const meta = person.metadata && typeof person.metadata === 'object' ? person.metadata : {};
  const candidates = [
    person.student_number,
    person.student_id,
    person.studentId,
    person.external_id,
    meta.student_number,
    meta.student_id,
    meta.studentId,
  ];
  for (const candidate of candidates) {
    if (candidate !== null && candidate !== undefined && String(candidate).trim() !== '') {
      return String(candidate).trim();
    }
  }
  return '';
}

function extractSectionText(person) {
  if (!person || typeof person !== 'object') return '';
  const meta = person.metadata && typeof person.metadata === 'object' ? person.metadata : {};
  const candidates = [
    person.section,
    person.year_and_section,
    person.yearSection,
    meta.year_and_section,
    meta.yearSection,
    meta.section,
    meta.program_section,
    meta.student_program,
    person.department,
    person.dept,
    meta.department,
  ];
  return candidates
    .filter(value => value !== null && value !== undefined && String(value).trim() !== '')
    .map(value => String(value).trim())
    .join(' ');
}

function scoreParticipantMatch(person, rawQuery, extraFields = []) {
  const query = foldText(rawQuery);
  if (!query) return 1;

  const fullName = foldText(person?.full_name);
  const email = foldText(person?.email);
  const studentNumberRaw = extractStudentNumber(person);
  const studentNumber = foldText(studentNumberRaw);
  const studentCompact = compactIdentifier(studentNumberRaw);
  const queryCompact = compactIdentifier(rawQuery);
  const queryHasDigit = /\d/.test(queryCompact);

  // 1. Exact identifier / primary field matches
  if (studentCompact && queryCompact.length >= 2 && studentCompact === queryCompact) return 1000;
  if (email && email === query) return 950;
  if (fullName && fullName === query) return 900;

  // 2. Prefix / substring on student number (hyphen & space insensitive)
  if (studentCompact && queryHasDigit && queryCompact.length >= 2) {
    if (studentCompact.startsWith(queryCompact)) return 820;
    if (studentCompact.includes(queryCompact)) return 760;
  }

  // 3. Prefix match on name or email
  if (fullName && fullName.startsWith(query)) return 750;
  if (email && email.startsWith(query)) return 720;

  // 4. Direct substring match on any searchable field
  const category = foldText(person?.participant_category);
  const categoryOther = foldText(person?.participant_category_other);
  const section = foldText(extractSectionText(person));
  const extras = extraFields.map(foldText).filter(Boolean);
  const allFields = [fullName, email, studentNumber, category, categoryOther, section, ...extras].filter(Boolean);

  if (fullName && fullName.includes(query)) return 680;
  if (email && email.includes(query)) return 660;
  if (studentNumber && studentNumber.includes(query)) return 650;
  if (allFields.some(field => field.includes(query))) return 600;

  // 5. Multi-token order-independent matching (e.g. "Juan Dela Cruz" vs "Dela Cruz, Juan Miguel")
  const tokens = searchTokens(rawQuery);
  if (tokens.length === 0) return 0;

  const nameNormalized = fullName.replace(/[,.;/()'"]+/g, ' ').replace(/\s+/g, ' ').trim();
  const nameWords = nameNormalized ? nameNormalized.split(' ') : [];
  const combinedHaystack = allFields
    .map(field => field.replace(/[,;/()'"]+/g, ' '))
    .join(' ');

  let allInName = nameWords.length > 0;
  let wordStartHits = 0;

  for (const token of tokens) {
    const tokenCompact = compactIdentifier(token);
    const tokenHasDigit = /\d/.test(tokenCompact);

    const inName = nameNormalized.includes(token);
    if (inName) {
      if (nameWords.some(word => word.startsWith(token))) wordStartHits++;
    } else {
      allInName = false;
    }

    const inCombined = inName
      || combinedHaystack.includes(token)
      || (studentCompact && tokenHasDigit && tokenCompact.length >= 2 && studentCompact.includes(tokenCompact));

    if (!inCombined) return 0;
  }

  if (allInName) return 500 + Math.min(wordStartHits * 10, 80);
  return 400 + Math.min(wordStartHits * 10, 80);
}

module.exports = {
  foldText,
  compactIdentifier,
  searchTokens,
  extractStudentNumber,
  scoreParticipantMatch,
};
