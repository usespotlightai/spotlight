import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import {
  pickOf,
  storedPick,
} from '@replays/infrastructure/persistence/drizzle/mappers/search-pick.mapper';
import { describe, expect, it } from 'vitest';

describe('a stored search pick', () => {
  it('keeps the candidate a decline left to a person, and none it did not (R11-P3-25)', () => {
    const left = {
      outcome: 'declined',
      reason: 'needs-a-person',
      leftToAPerson: CandidateId.of('cand_left'),
    } as const;

    expect(storedPick(left)).toEqual({
      outcome: 'declined',
      reason: 'needs-a-person',
      leftToAPerson: 'cand_left',
    });
    expect(pickOf(storedPick(left))).toEqual(left);
    expect(pickOf({ outcome: 'declined', reason: 'needs-a-person' })).toEqual({
      outcome: 'declined',
      reason: 'needs-a-person',
    });
  });
});
