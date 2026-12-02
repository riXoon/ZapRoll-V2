import { matchesParticipantQuery } from '../participantSearch';

describe('matchesParticipantQuery', () => {
  it('matches reordered and partial multi-word names', () => {
    expect(matchesParticipantQuery('Juan Dela Cruz', { fullName: 'Dela Cruz, Juan Miguel' })).toBe(true);
    expect(matchesParticipantQuery('Dela Cruz, Juan', { fullName: 'Juan P. Dela Cruz' })).toBe(true);
    expect(matchesParticipantQuery('  juan   cruz ', { fullName: 'Dela Cruz, Juan' })).toBe(true);
  });

  it('matches diacritic-insensitive names', () => {
    expect(matchesParticipantQuery('Maria Pena', { fullName: 'Peña, María Clara' })).toBe(true);
    expect(matchesParticipantQuery('Peña', { fullName: 'Pena, Jose' })).toBe(true);
  });

  it('matches hyphenless and hyphenated student numbers', () => {
    expect(matchesParticipantQuery('260042', { fullName: 'Ana Cruz', studentNumber: '26-0042' })).toBe(true);
    expect(matchesParticipantQuery('26-0042', { fullName: 'Ana Cruz', studentNumber: '260042' })).toBe(true);
    expect(matchesParticipantQuery('26 0042', { fullName: 'Ana Cruz', studentNumber: '26–0042' })).toBe(true);
  });

  it('preserves underscores in emails and matches extra fields like section', () => {
    expect(matchesParticipantQuery('ana_cruz@example.test', { fullName: 'Ana Cruz', email: 'ana_cruz@example.test' })).toBe(true);
    expect(matchesParticipantQuery('BSCS 3A', { fullName: 'Ana Cruz', extras: ['BSCS 3A'] })).toBe(true);
  });

  it('does not match unrelated records', () => {
    expect(matchesParticipantQuery('Mark Lee', { fullName: 'Ana Cruz', email: 'ana@example.test', studentNumber: '26-0042' })).toBe(false);
  });
});
