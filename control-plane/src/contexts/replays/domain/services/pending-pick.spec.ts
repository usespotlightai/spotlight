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
  it('is pending while the newest search chooses or opens its own config pull request', () => {
    expect(pendingPickOf(null, false, false)).toBeNull();
    expect(pendingPickOf(newest({ awaitsPick: true }), false, false)).toBe(
      'choosing',
    );
    expect(
      pendingPickOf(
        newest({ pickedCandidate: CandidateId.of('c') }),
        false,
        false,
      ),
    ).toBe('opening');
    expect(
      pendingPickOf(
        newest({ pickedCandidate: CandidateId.of('c') }),
        true,
        false,
      ),
    ).toBeNull();
    expect(pendingPickOf(newest(), false, false)).toBeNull();
  });

  it('is pending for a pick that waited for another config pull request only once that one merged or closed (R11-P1-104)', () => {
    // While it is open, that pull request is the station's change, as before the pick waited.
    expect(
      pendingPickOf(newest({ waitsForPullRequest: true }), false, true),
    ).toBeNull();
    expect(
      pendingPickOf(newest({ waitsForPullRequest: true }), false, false),
    ).toBe('waiting');
  });
});
