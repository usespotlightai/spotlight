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

  it('keeps when a pick was made, that it was made again, and how often that failed, and reads a pick kept before as having none (R11-P1-105)', () => {
    const decidedAt = new Date('2026-10-01T22:44:00.000Z');
    const again = {
      outcome: 'picked',
      candidateId: CandidateId.of('cand_fix'),
      decidedAt,
      repicked: true,
    } as const;
    const waits = {
      outcome: 'declined',
      reason: 'pull-request-open',
      decidedAt,
      repickFailure: {
        since: decidedAt,
        lastingSince: decidedAt,
        last: decidedAt,
      },
    } as const;
    const unread = {
      outcome: 'declined',
      reason: 'pull-request-open',
      repickFailure: { since: decidedAt, last: decidedAt },
    } as const;

    expect(storedPick(again)).toEqual({
      outcome: 'picked',
      candidateId: 'cand_fix',
      decidedAt: '2026-10-01T22:44:00.000Z',
      repicked: true,
    });
    expect(pickOf(storedPick(again))).toEqual(again);
    expect(pickOf(storedPick(waits))).toEqual(waits);
    expect(pickOf(storedPick(unread))).toEqual(unread);
    expect(pickOf({ outcome: 'declined', reason: 'superseded' })).toEqual({
      outcome: 'declined',
      reason: 'superseded',
    });
  });
});
