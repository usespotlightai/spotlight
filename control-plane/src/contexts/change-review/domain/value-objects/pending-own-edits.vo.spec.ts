import { PendingOwnEdits } from '@change-review/domain/value-objects/pending-own-edits.vo';
import { describe, expect, it } from 'vitest';

const sent = (...edits: string[]): PendingOwnEdits =>
  edits.reduce(
    (pending, each) => pending.sending(each),
    PendingOwnEdits.none(),
  );

describe('PendingOwnEdits', () => {
  it('waits for each edit sent until it comes back, in the order of the last time each was sent', () => {
    const pending = sent('A', 'B', 'A');

    expect(pending.sent).toEqual(['B', 'A']);
    expect(pending.isLast('A')).toBe(true);
    expect(pending.isLast('B')).toBe(false);
    expect(pending.cameBack('A').sent).toEqual(['B']);
    expect(pending.cameBack('A').includes('A')).toBe(false);
    expect(PendingOwnEdits.none().isLast('A')).toBe(false);
  });

  it('waits for the last five edits sent, and a refused one takes no place among them', () => {
    const pending = sent('1', '2', '3', '4', '5', '6').refused();

    expect(pending.sent).toEqual(['2', '3', '4', '5', '6']);
    expect(pending.lastRefused).toBe(true);
  });

  it('has none sent as its last while GitHub refused the one after them', () => {
    const pending = sent('A', 'B').refused();

    expect(pending.isLast('B')).toBe(false);
    expect(pending.cameBack('A').lastRefused).toBe(true);
  });

  it('is over the refused one once a later edit is sent', () => {
    const pending = sent('A').refused().sending('B');

    expect(pending.lastRefused).toBe(false);
    expect(pending.isLast('B')).toBe(true);
  });

  it('is over the refused one once someone else’s edit overtakes it, and still waits for those sent', () => {
    const pending = sent('A').refused().overtaken();

    expect(pending.lastRefused).toBe(false);
    expect(pending.isLast('A')).toBe(true);
  });
});
