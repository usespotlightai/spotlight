import { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import {
  CLOCK,
  IDS,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { PatternSignalsUnreadError } from '@replays/domain/exceptions/pattern-signals-unread.error';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

describe('recording a pattern search’s replay that ended', () => {
  it('lets the event come again, rather than call the candidate no help, when its runs could not be scored', async () => {
    const replayId = ReplayId.of('replay_fix');
    const search = partial<Search>({
      id: SearchId.of('search_1'),
      budget: partial<Search['budget']>({ ceiling: Money.ceiling(100, 'USD') }),
      aim: partial<NonNullable<Search['aim']>>({ reproduction: null }),
      proposals: [
        partial<Search['proposals'][number]>({
          candidateId: CandidateId.of('candidate_fix'),
          replay: partial<Search['proposals'][number]['replay']>({
            is: (other: ReplayId) => other.equals(replayId),
          }),
        }),
      ],
    });
    const progress = new RecordSearchProgress(
      partial<SearchRepository>({
        find: async () => search,
        locked: async () => search,
      }),
      partial<ReplayRepository>({ ofSearch: async () => [] }),
      partial<SetHealths>({
        standardAt: async () => ({
          minGain: 0.05,
          threshold: null,
          fingerprint: null,
        }),
      }),
      partial<ReplayCalibrations>({}),
      partial<SignalledReplays>({
        of: async () => null,
        dropsOf: async () => null,
      }),
      IDS,
      CLOCK,
      TRANSACTION,
    );

    await expect(
      progress.replayEnded(
        partial<ReplayEnded>({
          searchId: search.id,
          replayId,
          state: 'finished',
        }),
      ),
    ).rejects.toThrow(PatternSignalsUnreadError);
  });
});
