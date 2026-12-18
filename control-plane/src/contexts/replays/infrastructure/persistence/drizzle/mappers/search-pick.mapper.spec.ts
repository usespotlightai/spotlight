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

  it('keeps the candidate a pick waits with for another config pull request, and reads a waiting pick kept before it as waiting with none (R11-P1-104)', () => {
    const waiting = {
      outcome: 'declined',
      reason: 'pull-request-open',
      waitingCandidate: CandidateId.of('cand_fix'),
    } as const;

    expect(storedPick(waiting)).toEqual({
      outcome: 'declined',
      reason: 'pull-request-open',
      waitingCandidate: 'cand_fix',
    });
    expect(pickOf(storedPick(waiting))).toEqual(waiting);
    expect(
      pickOf({ outcome: 'declined', reason: 'pull-request-open' }),
    ).toEqual({ outcome: 'declined', reason: 'pull-request-open' });
  });
});
