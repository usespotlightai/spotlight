import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { NOW } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const TERMS = { needed: 3, waitDays: 21 };

describe('a gate that is stopped', () => {
  it('waited for its tasks or replayed them until then', () => {
    const waiting = SearchGate.reopened({
      ...TERMS,
      keep: [CandidateId.of('candidate_fix')],
      at: NOW,
    });
    const stopped = waiting.stopped('requested');

    expect(stopped.stoppedFor).toBe('requested');
    expect(stopped.isClosed).toBe(true);
    for (const over of [
      stopped,
      waiting.closedWith([]),
      SearchGate.of(TERMS),
    ]) {
      expect(() => over.stopped('turned-off')).toThrow(InvalidSearchError);
    }
  });

  it('is stored as closed', () => {
    const stored = {
      ...TERMS,
      from: NOW,
      tasks: [],
      seed: null,
      replays: [],
      stoppedFor: 'requested',
    } as const;

    expect(SearchGate.rehydrate({ ...stored, closed: true }).stoppedFor).toBe(
      'requested',
    );
    expect(() => SearchGate.rehydrate({ ...stored, closed: false })).toThrow(
      InconsistentStateError,
    );
  });
});
