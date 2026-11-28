const { Workbook } = require('exceljs');

const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const studentPrograms = ['Information Technology', 'Information Systems', 'Computer Science'];
const categories = [...studentPrograms.map(program => `${program} Student`), 'CCS Faculty Member', 'Alumni', 'Other'];
const headers = [
  /^timestamp$/, /^email address$/, /^full name\b/, /^email address$/, /^active contact number\b/,
  /^year and section\b/, /^student number\b/, /^participant category$/, /^day 1\b/, /^day 2\b/, /^day 3\b/,
  /^do you have any preferred seminar\b/, /^do you have any special requirements\b/,
  /^how did you hear about the ccs summit\b/, /^acknowledg(?:e)?ment of data privacy compliance$/,
];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function workbookError(message) {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value?.richText)) return value.richText.map(part => part.text).join('').trim();
  // Google Sheets exports email cells as ExcelJS hyperlink objects: { text, hyperlink }
  if (value && typeof value === 'object') {
    if ('text' in value) {
      const inner = text(value.text);
      if (inner) return inner;
    }
    if (typeof value.hyperlink === 'string') {
      return value.hyperlink.replace(/^mailto:/i, '').trim();
    }
    if ('result' in value) {
      return text(value.result);
    }
  }
  return '';
}

function contactText(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const digits = String(Math.trunc(value));
    // Restore leading 0 stripped by Excel/Sheets for 10-digit Philippine mobile numbers (9XXXXXXXXX)
    return /^9\d{9}$/.test(digits) ? `0${digits}` : digits;
  }
  return text(value);
}

function studentNumberText(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).trim();
  return text(value);
}

function timeStamp(value, uses1904) {
  const date = value instanceof Date ? value : typeof value === 'number'
    ? new Date(Math.round((value - (uses1904 ? 24107 : 25569)) * 86400000)) : null;
  return date && Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 1900 && date.getUTCFullYear() <= 9999
    ? date.toISOString().slice(0, -1) : '';
}

function readRow(row, uses1904) {
  const value = column => row.getCell(column).value;
  const answer = column => text(value(column));
  const notes = [];
  const fullName = answer(3);
  const collectedEmail = answer(2).toLowerCase();
  const typedEmail = answer(4).toLowerCase();
  const email = collectedEmail || typedEmail;
  const categoryAnswer = answer(8);
  const category = categories.find(label => label.toLowerCase() === categoryAnswer.toLowerCase()) ?? 'Other';
  const program = studentPrograms.find(name => category === `${name} Student`);
  const role = program ? 'Student' : category;
  const studentNumber = studentNumberText(value(7));
  const studentKey = program ? studentNumber.replace(/\s/g, '').replace(/[‐‑‒–—−]/g, '-').toUpperCase() : '';
  const contactNumber = contactText(value(5));
  const submittedLocal = timeStamp(value(1), uses1904);
  const day1 = answer(9), day2 = answer(10), day3 = answer(11);
  const consent = answer(15).replace(/\s+/g, ' ').toLowerCase();

  if (!fullName || fullName.length > 200) notes.push('invalid_name');
  if (collectedEmail && typedEmail && collectedEmail !== typedEmail) notes.push('email_mismatch');
  if (!emailPattern.test(email) || email.length > 254) notes.push('invalid_email');
  if (!submittedLocal) notes.push('invalid_timestamp');
  if (!categoryAnswer) notes.push('missing_category');
  if (program && (typeof value(7) === 'number' || !/^[A-Z\d][A-Z\d-]{0,63}$/.test(studentKey))) {
    notes.push('invalid_student_number');
  }
  if (!day1 || !day2 || (value(11) !== null && !day3 && typeof value(11) !== 'string')) notes.push('invalid_session_choice');
  if (!/^i have read and understood\b.*\band agree to the collection\b/.test(consent)) {
    notes.push(/\bdo not agree\b/.test(consent) ? 'privacy_declined' : 'privacy_unrecognized');
  }

  const metadata = {
    participant_category: category,
    ...(category === 'Other' && categoryAnswer && categoryAnswer.toLowerCase() !== 'other'
      ? { participant_category_other: categoryAnswer } : {}),
    ...(program ? { student_number: studentNumber, student_program: program }
      : studentNumber ? { google_forms_student_number_answer: studentNumber } : {}),
    contact_number: contactNumber, year_and_section: answer(6),
    day_1_session_preference: day1, day_2_session_preference: day2, day_3_session_preference: day3,
    activity_concerns: answer(12), special_requirements: answer(13), referral_source: answer(14),
    privacy_acknowledgment: answer(15),
  };
  return {
    rowNumber: row.number, fullName, category, notes, studentKey,
    record: { rowNumber: row.number, fullName, email, role, submittedLocal, metadata },
  };
}

async function parseSummitWorkbook(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) workbookError('Upload a Google Forms .xlsx workbook.');
  const workbook = new Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    workbookError('The file could not be read as an Excel .xlsx workbook.');
  }
  const matchingSheets = workbook.worksheets.filter(sheet => headers.every((pattern, index) =>
    pattern.test(text(sheet.getRow(1).getCell(index + 1).value).replace(/\s+/g, ' ').toLowerCase())));
  if (matchingSheets.length !== 1) workbookError('Use a Google Forms export with the expected 15 columns and two separate email columns.');
  if (matchingSheets[0].actualRowCount > 5001) workbookError('Upload up to 5,000 responses per workbook.');

  const rows = [];
  matchingSheets[0].eachRow((row, index) => {
    if (index > 1 && headers.some((_, column) => row.getCell(column + 1).value !== null && row.getCell(column + 1).value !== '')) {
      rows.push(readRow(row, workbook.properties.date1904));
    }
  });

  const groups = new Map();
  for (const row of rows.filter(item => item.notes.length === 0)) {
    for (const key of [`email:${row.record.email}`, ...(row.studentKey ? [`student:${row.studentKey}`] : [])]) {
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
  }
  const repeats = new Set();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const responses = new Set(group.map(({ record: { fullName, email, role, metadata } }) =>
      JSON.stringify({ fullName, email, role, metadata })));
    if (responses.size === 1) group.slice(1).forEach(row => repeats.add(row.rowNumber));
    else group.forEach(row => { if (!row.notes.includes('conflicting_workbook_rows')) row.notes.push('conflicting_workbook_rows'); });
  }
  return {
    records: rows.filter(row => !row.notes.length && !repeats.has(row.rowNumber)).map(row => row.record),
    rows: rows.map(({ rowNumber, fullName, category, notes }) => ({
      rowNumber, fullName, category, notes,
      ...(notes.length ? { status: 'review' } : repeats.has(rowNumber) ? { status: 'skip', notes: ['duplicate_workbook_row'] } : {}),
    })),
  };
}

module.exports = { workbookType, categories, studentPrograms, parseSummitWorkbook };
