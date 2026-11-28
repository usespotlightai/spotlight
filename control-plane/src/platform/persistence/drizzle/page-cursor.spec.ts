import {
  encodeCursor,
  isSortableTime,
  sortableTimeOf,
} from '@platform/persistence/drizzle/keyset';
import {
  cursorOf,
  timeCursorOf,
} from '@platform/persistence/drizzle/page-cursor';
import { InvalidPageCursorError } from '@shared-kernel/application/errors/invalid-page-cursor.error';
import { describe, expect, it } from 'vitest';

const TIME_CURSOR = encodeCursor({
  key: '2026-11-06T09:30:00.123456',
  id: 'run_1',
});

const RANK_CURSOR = encodeCursor({ key: 'a0', id: 'task_1' });

describe('the cursor a reader reads a page after', () => {
  it('reads from the start without a cursor', () => {
    expect(timeCursorOf(null)).toBeNull();
  });

  it('takes a cursor whose key the list sorts by', () => {
    expect(timeCursorOf(TIME_CURSOR)).toEqual({
      key: '2026-11-06T09:30:00.123456',
      id: 'run_1',
    });
    expect(cursorOf(RANK_CURSOR)).toEqual({ key: 'a0', id: 'task_1' });
  });

  it('refuses a cursor that does not decode', () => {
    expect(() => cursorOf('not-a-cursor')).toThrow(InvalidPageCursorError);
  });

  it('refuses a cursor from a list that sorts by another key', () => {
    expect(() => timeCursorOf(RANK_CURSOR)).toThrow(InvalidPageCursorError);
  });

  it('writes a time as the key a list sorts by, to the microsecond', () => {
    const key = sortableTimeOf(new Date('2026-11-06T09:30:00.123Z'));

    expect(key).toBe('2026-11-06T09:30:00.123000');
    expect(isSortableTime(key)).toBe(true);
  });
});
