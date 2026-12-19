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
const PICKED = { pickedCandidate: CandidateId.of('c') };

describe('the pick a station waits for', () => {
  it('is pending while the newest search chooses or opens its own config pull request', () => {
    expect(pendingPickOf(null, false, null)).toBeNull();
    expect(pendingPickOf(newest({ awaitsPick: true }), false, null)).toBe(
      'choosing',
    );
    expect(pendingPickOf(newest(PICKED), false, null)).toBe('opening');
    expect(pendingPickOf(newest(PICKED), true, null)).toBeNull();
    expect(pendingPickOf(newest(), false, null)).toBeNull();
  });

  it('is pending for a pick that waited for another config pull request, whichever search is the newest, while it is to be made again or to open (R11-P1-104, R11-P1-105)', () => {
    // The newest search's own config pull request merged: the waiting pick of another search is still to come.
    expect(pendingPickOf(newest(PICKED), true, 'waiting')).toBe('waiting');
    expect(pendingPickOf(null, false, 'waiting')).toBe('waiting');
    // Made again, its config pull request is still to open.
    expect(pendingPickOf(newest(PICKED), true, 'opening')).toBe('opening');
    // The newest search chooses first.
    expect(pendingPickOf(newest({ awaitsPick: true }), false, 'waiting')).toBe(
      'choosing',
    );
  });
});
