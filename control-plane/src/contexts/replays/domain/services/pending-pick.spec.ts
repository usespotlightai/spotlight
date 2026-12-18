import { pendingPickOf } from '@replays/domain/services/pending-pick';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

const newest = (
  over: Partial<Parameters<typeof pendingPickOf>[0] & object> = {},
) => ({
  id: SearchId.of('search_1'),
  awaitsPick: false,
  waitsForPullRequest: false,
  pickedCandidate: null,
  ...over,
});

describe('the pick a station waits for', () => {
  it('is pending while the newest search chooses, waits for another config pull request, or opens its own', () => {
    expect(pendingPickOf(null, false)).toBeNull();
    expect(pendingPickOf(newest({ awaitsPick: true }), false)).toBe('choosing');
    // R11-P1-104: a proven pick that waits for another config pull request is a result to come.
    expect(pendingPickOf(newest({ waitsForPullRequest: true }), false)).toBe(
      'waiting',
    );
    expect(
      pendingPickOf(newest({ pickedCandidate: CandidateId.of('c') }), false),
    ).toBe('opening');
    expect(
      pendingPickOf(newest({ pickedCandidate: CandidateId.of('c') }), true),
    ).toBeNull();
    expect(pendingPickOf(newest(), false)).toBeNull();
  });
});
