import { ArrivalStanding } from '@notifications/domain/services/arrival-standing';
import { describe, expect, it } from 'vitest';

describe('ArrivalStanding', () => {
  it.each([
    ['it waits for them and they have not seen it', false, true, true],
    ['they opened it', true, true, false],
    ['it waits for somebody else, or for nobody', false, false, false],
    ['they opened it and it waits for them no more', true, false, false],
  ])(
    'tells a person of an item when %s: %s, %s → %s',
    (_, seenByThem, waitsForThem, asks) => {
      expect(ArrivalStanding.asks({ seenByThem, waitsForThem })).toBe(asks);
    },
  );
});
