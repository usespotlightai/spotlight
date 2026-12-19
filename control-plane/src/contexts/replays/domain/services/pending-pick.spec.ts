import { pendingPickOf } from '@replays/domain/services/pending-pick';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

const newest = (
  over: Partial<Parameters<typeof pendingPickOf>[0] & object> = {},
) => ({
  id: SearchId.of('search_1'),
  awaitsPick: false,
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

  it('is pending for a pick that waited for another config pull request once it is to be made again, whichever search is the newest (R11-P1-104, R11-P1-105)', () => {
    // The newest search's own config pull request merged: the waiting pick of a search that declined after it started is still to come.
    expect(
      pendingPickOf(
        newest({ pickedCandidate: CandidateId.of('c') }),
        true,
        true,
      ),
    ).toBe('waiting');
    expect(pendingPickOf(null, false, true)).toBe('waiting');
    // The newest search chooses first.
    expect(pendingPickOf(newest({ awaitsPick: true }), false, true)).toBe(
      'choosing',
    );
  });
});
