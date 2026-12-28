import { ArrivalStanding } from '@notifications/domain/services/arrival-standing';
import { describe, expect, it } from 'vitest';

const WAITING = { unread: true, isReadTogether: false, waitsForThem: true };

describe('ArrivalStanding', () => {
  it.each([
    ['is unread and waits', WAITING],
    ['is unread and read together', { ...WAITING, isReadTogether: true }],
    [
      'waits, though somebody read it for everybody',
      { ...WAITING, isReadTogether: true, unread: false },
    ],
  ])('lets a notification out while its item %s', (_, item) => {
    expect(ArrivalStanding.goesOut(item)).toBe(true);
  });

  it.each([
    ['its person read it', { ...WAITING, unread: false }],
    ['it waits for the person no more', { ...WAITING, waitsForThem: false }],
    [
      'it is answered, unread as it is for everybody',
      { ...WAITING, isReadTogether: true, waitsForThem: false },
    ],
  ])('keeps it back once %s', (_, item) => {
    expect(ArrivalStanding.goesOut(item)).toBe(false);
  });
});
