import { firstOpenerOf } from '@work/infrastructure/persistence/drizzle/first-opener';
import { describe, expect, it } from 'vitest';

const NOON = new Date('2026-12-28T12:00:00.000Z');
const LATER = new Date('2026-12-28T12:05:00.000Z');

describe('firstOpenerOf', () => {
  it('names who opened the note', () => {
    expect(
      firstOpenerOf({ readAt: NOON, readBy: 'ada', readByAt: new Date(NOON) }),
    ).toBe('ada');
  });

  it.each([
    ['came back unread', null],
    ['was opened again by somebody not known', LATER],
  ])('names nobody when the note %s on an older server', (_, readAt) => {
    expect(firstOpenerOf({ readAt, readBy: 'ada', readByAt: NOON })).toBeNull();
  });

  it('names nobody when only an older server read the note', () => {
    expect(
      firstOpenerOf({ readAt: NOON, readBy: null, readByAt: null }),
    ).toBeNull();
  });
});
