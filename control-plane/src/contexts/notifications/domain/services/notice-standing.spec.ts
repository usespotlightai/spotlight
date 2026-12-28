import { NoticeStanding } from '@notifications/domain/services/notice-standing';
import { describe, expect, it } from 'vitest';

describe('NoticeStanding', () => {
  it('lets a notice out while its item is unread and waits', () => {
    expect(NoticeStanding.goesOut({ unread: true, waits: true })).toBe(true);
  });

  it.each([
    ['is not in the inbox any more', null],
    ['is read', { unread: false, waits: true }],
    ['is answered or settled', { unread: true, waits: false }],
  ])('keeps it back once the item %s', (_, item) => {
    expect(NoticeStanding.goesOut(item)).toBe(false);
  });
});
