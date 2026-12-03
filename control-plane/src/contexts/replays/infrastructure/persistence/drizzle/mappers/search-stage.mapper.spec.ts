import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import {
  searchStageOf,
  type StoredSearchStage,
} from '@replays/infrastructure/persistence/drizzle/mappers/search-stage.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-01-01T00:00:00Z');

const HELD_OUT = [
  {
    candidateId: CandidateId.of('candidate_one'),
    replay: SearchReplay.planned(ReplayId.of('replay_held_out')),
  },
];

const PICK: SearchPick = {
  outcome: 'picked',
  candidateId: CandidateId.of('candidate_one'),
};

const ASKED = [
  SearchRequest.of({
    candidateId: CandidateId.of('candidate_asked'),
    name: CandidateName.searched('asked'),
    requestedBy: UserId.of('user_asking'),
  }),
];

const searching: StoredSearchStage = {
  state: 'searching',
  stopReason: null,
  heldOut: [],
  requests: ASKED,
  dropped: [],
  pick: null,
  endedAt: null,
};

const finished: StoredSearchStage = {
  state: 'finished',
  stopReason: 'stalled',
  heldOut: HELD_OUT,
  requests: [],
  dropped: ASKED,
  pick: PICK,
  endedAt: AT,
};

const refusal = (problem: string) =>
  new InconsistentStateError('search', problem);

describe('searchStageOf', () => {
  it('loads each state with the facts it holds', () => {
    expect(searchStageOf({ ...searching, state: 'seeding' })).toEqual({
      kind: 'seeding',
      requests: ASKED,
    });
    expect(searchStageOf(searching)).toEqual({
      kind: 'searching',
      requests: ASKED,
    });
    expect(
      searchStageOf({
        ...searching,
        state: 'holding-out',
        stopReason: 'iterations-spent',
        heldOut: HELD_OUT,
        requests: [],
        dropped: ASKED,
      }),
    ).toEqual({
      kind: 'holding-out',
      stopReason: 'iterations-spent',
      heldOut: HELD_OUT,
      dropped: ASKED,
    });
    expect(searchStageOf(finished)).toEqual({
      kind: 'finished',
      stopReason: 'stalled',
      heldOut: HELD_OUT,
      dropped: ASKED,
      endedAt: AT,
      pick: PICK,
    });
    expect(
      searchStageOf({
        ...finished,
        state: 'stopped',
        stopReason: 'turned-off',
        pick: null,
      }),
    ).toEqual({
      kind: 'stopped',
      stopReason: 'turned-off',
      heldOut: HELD_OUT,
      dropped: ASKED,
      endedAt: AT,
    });
  });

  it('refuses requests waiting once the search stopped searching, and requests dropped while it searches', () => {
    expect(() =>
      searchStageOf({ ...finished, requests: ASKED, dropped: [] }),
    ).toThrow(
      refusal('keeps requested candidates waiting only while it searches'),
    );
    expect(() =>
      searchStageOf({ ...searching, requests: [], dropped: ASKED }),
    ).toThrow(
      refusal('drops requested candidates only once it stopped searching'),
    );
  });

  it('refuses a search whose end and state disagree', () => {
    const problem = refusal(
      'has an end time when, and only when, it has ended',
    );

    expect(() => searchStageOf({ ...finished, endedAt: null })).toThrow(
      problem,
    );
    expect(() => searchStageOf({ ...searching, endedAt: AT })).toThrow(problem);
  });

  it('refuses a search that says why it stopped searching while it searches, or not once it stopped', () => {
    const problem = refusal(
      'says why it stopped searching when, and only when, it has',
    );

    expect(() =>
      searchStageOf({ ...searching, stopReason: 'stalled' }),
    ).toThrow(problem);
    expect(() => searchStageOf({ ...finished, stopReason: null })).toThrow(
      problem,
    );
  });

  it('refuses a search that held out before it stopped searching', () => {
    expect(() => searchStageOf({ ...searching, heldOut: HELD_OUT })).toThrow(
      refusal('held out candidates before it stopped searching'),
    );
  });

  it('refuses a pick before the search finished', () => {
    expect(() =>
      searchStageOf({
        ...finished,
        state: 'stopped',
        stopReason: 'turned-off',
      }),
    ).toThrow(refusal('picks a candidate only once it has finished'));
  });
});
