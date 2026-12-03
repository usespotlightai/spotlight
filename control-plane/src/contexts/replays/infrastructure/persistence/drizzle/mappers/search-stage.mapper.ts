import type {
  HeldOutReplay,
  SearchStage,
} from '@replays/domain/aggregates/search.aggregate';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import type { SearchState } from '@replays/domain/value-objects/search-state';
import type { SearchStopReason } from '@replays/domain/value-objects/search-stop-reason';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export interface StoredSearchStage {
  readonly state: SearchState;
  readonly stopReason: SearchStopReason | null;
  readonly heldOut: readonly HeldOutReplay[];
  readonly requests: readonly SearchRequest[];
  readonly dropped: readonly SearchRequest[];
  readonly pick: SearchPick | null;
  readonly endedAt: Date | null;
}

const END_TIME = 'has an end time when, and only when, it has ended';

const STOP_REASON = 'says why it stopped searching when, and only when, it has';

const refuseIf = (fault: boolean, problem: string): void => {
  if (fault) {
    throw new InconsistentStateError('search', problem);
  }
};

const endedAtOf = (stored: StoredSearchStage): Date => {
  if (stored.endedAt === null) {
    throw new InconsistentStateError('search', END_TIME);
  }

  return stored.endedAt;
};

const stopReasonOf = (stored: StoredSearchStage): SearchStopReason => {
  if (stored.stopReason === null) {
    throw new InconsistentStateError('search', STOP_REASON);
  }

  return stored.stopReason;
};

const stoppedSearching = (stored: StoredSearchStage) => {
  const stopReason = stopReasonOf(stored);

  refuseIf(
    stored.requests.length > 0,
    'keeps requested candidates waiting only while it searches',
  );

  return {
    stopReason,
    heldOut: [...stored.heldOut],
    dropped: [...stored.dropped],
  };
};

const refusePick = (stored: StoredSearchStage): void =>
  refuseIf(stored.pick !== null, 'picks a candidate only once it has finished');

export const searchStageOf = (stored: StoredSearchStage): SearchStage => {
  const { state } = stored;

  switch (state) {
    case 'seeding':
    case 'searching':
      refuseIf(stored.endedAt !== null, END_TIME);
      refuseIf(stored.stopReason !== null, STOP_REASON);
      refuseIf(
        stored.heldOut.length > 0,
        'held out candidates before it stopped searching',
      );
      refusePick(stored);
      refuseIf(
        stored.dropped.length > 0,
        'drops requested candidates only once it stopped searching',
      );

      return { kind: state, requests: [...stored.requests] };
    case 'holding-out':
    case 'waiting':
      refuseIf(stored.endedAt !== null, END_TIME);
      refusePick(stored);

      return { kind: state, ...stoppedSearching(stored) };
    case 'finished':
      return {
        kind: state,
        endedAt: endedAtOf(stored),
        ...stoppedSearching(stored),
        pick: stored.pick,
      };
    case 'stopped':
      refusePick(stored);

      return {
        kind: state,
        endedAt: endedAtOf(stored),
        ...stoppedSearching(stored),
      };
  }
};
