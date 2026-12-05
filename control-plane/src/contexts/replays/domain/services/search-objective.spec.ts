import { objectiveFor } from '@replays/domain/services/search-objective';
import {
  type SetHealth,
  UNREAD_HEALTH,
} from '@replays/domain/services/set-health';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { describe, expect, it } from 'vitest';

describe('objectiveFor', () => {
  const saturated: SetHealth = {
    ...UNREAD_HEALTH,
    saturation: {
      replayId: ReplayId.of('replay-1'),
      rate: 1,
      interval: null,
      saturated: true,
      measuredAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  };

  it('aims a search for a pattern at its claim, so station success has no say in its headroom (DOP-61)', () => {
    expect(objectiveFor(null, UNREAD_HEALTH, true)).toBe('pattern');
    expect(objectiveFor('success', saturated, true)).toBe('pattern');
  });

  it('keeps the line’s objective, else cost once the set saturates', () => {
    expect(objectiveFor('success', saturated, false)).toBe('success');
    expect(objectiveFor(null, saturated, false)).toBe('cost');
    expect(objectiveFor(null, UNREAD_HEALTH, false)).toBe('success');
  });
});
