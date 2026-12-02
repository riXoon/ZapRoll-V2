const UNICODE_DASHES = /[\u2010\u2011\u2012\u2013\u2014\u2212]/g;
const COMBINING_MARKS = /[\u0300-\u036f]/g;

export function foldSearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(UNICODE_DASHES, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function compactIdentifier(value: unknown): string {
  return foldSearchText(value).replace(/[^a-z0-9]/g, '');
}

export function searchTokens(rawQuery: string): string[] {
  const folded = foldSearchText(rawQuery);
  if (!folded) return [];
  return folded
    .split(/[\s,;/]+/)
    .map(token => token.replace(/^['".()]+|['".()]+$/g, ''))
    .filter(Boolean);
}

export function matchesParticipantQuery(
  rawQuery: string,
  fields: {
    fullName?: string | null;
    email?: string | null;
    studentNumber?: string | null;
    extras?: (string | null | undefined)[];
  },
): boolean {
  const query = foldSearchText(rawQuery);
  if (!query) return true;

  const fullName = foldSearchText(fields.fullName);
  const email = foldSearchText(fields.email);
  const studentNumber = foldSearchText(fields.studentNumber);
  const studentCompact = compactIdentifier(fields.studentNumber);
  const queryCompact = compactIdentifier(rawQuery);

  if (studentCompact && /\d/.test(queryCompact) && queryCompact.length >= 2 && studentCompact.includes(queryCompact)) {
    return true;
  }

  const extras = (fields.extras ?? []).map(foldSearchText).filter(Boolean);
  const allFields = [fullName, email, studentNumber, ...extras].filter(Boolean);
  if (allFields.some(field => field.includes(query))) return true;

  const tokens = searchTokens(rawQuery);
  if (tokens.length === 0) return true;

  const combined = allFields.map(field => field.replace(/[,;/()'"]+/g, ' ')).join(' ');
  return tokens.every(token => {
    if (combined.includes(token)) return true;
    const tokenCompact = compactIdentifier(token);
    return Boolean(studentCompact && /\d/.test(tokenCompact) && tokenCompact.length >= 2 && studentCompact.includes(tokenCompact));
  });
}
