import { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import {
  CLOCK,
  IDS,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { PatternSignalsUnreadError } from '@replays/domain/exceptions/pattern-signals-unread.error';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

describe('recording a pattern search’s replay that ended', () => {
  it('lets the event come again, rather than call the candidate no help, when its runs could not be scored', async () => {
    const replayId = ReplayId.of('replay_fix');
    const search = partial<Search>({
      id: SearchId.of('search_1'),
      budget: partial<Search['budget']>({ ceiling: Money.ceiling(100, 'USD') }),
      scoredPattern: partial<NonNullable<Search['aim']>>({
        reproduction: null,
      }),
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
      partial<SearchThresholds>({}),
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

  it('tells whether the seed reproduces a judged claim only once the judge marked every run that ended, even after the seed stopped at its ceiling', async () => {
    const seedId = ReplayId.of('replay_seed');
    const search: Search = partial<Search>({
      id: SearchId.of('search_1'),
      wantsReproduction: true,
      split: partial<Search['split']>({ heldOut: [] }),
      reproduced: (): Search => search,
      seed: partial<Search['seed']>({
        replay: partial<Search['seed']['replay']>({
          is: (other: ReplayId) => other.equals(seedId),
        }),
      }),
      scoredPattern: partial<NonNullable<Search['aim']>>({
        reproduction: null,
        provesOnCanary: false,
        gate: 'conditional',
        judgedClaim: 'The run does the work without the mistake.',
      }),
    });
    const marking = { current: true };
    const seed = partial<Replay>({
      id: seedId,
      searchId: search.id,
      outcome: () =>
        partial<ReplayOutcome>({
          id: seedId,
          endedAt: new Date(),
          entries: [
            partial<ReplayOutcome['entries'][number]>({
              hasEnded: true,
              claimMarking: marking.current,
              measures: partial<
                NonNullable<ReplayOutcome['entries'][number]['measures']>
              >({ steps: 4 }),
            }),
          ],
        }),
    });
    const read: string[] = [];
    const progress = new RecordSearchProgress(
      partial<SearchRepository>({
        find: async () => search,
        locked: async () => search,
      }),
      partial<ReplayRepository>({
        find: async () => seed,
        ofSearch: async () => [seed],
      }),
      partial<SetHealths>({}),
      partial<ReplayCalibrations>({}),
      partial<SignalledReplays>({
        of: async () => {
          read.push('seed');
          return [];
        },
      }),
      partial<SearchThresholds>({}),
      IDS,
      CLOCK,
      TRANSACTION,
    );
    const concluded = partial<ReplayEntryConcluded>({ replayId: seedId });

    await progress.entryConcluded(concluded);
    expect(read).toEqual([]);

    marking.current = false;
    await progress.entryConcluded(concluded);
    expect(read).toEqual(['seed']);
  });

  it('tells the search whether it read the whole seed, so a pattern recurring on its own tasks waits for the others (DOP-52)', async () => {
    const seedId = ReplayId.of('replay_seed');
    const own = TaskId.of('task_own');
    const wholes: boolean[] = [];
    const search: Search = partial<Search>({
      id: SearchId.of('search_1'),
      wantsReproduction: true,
      split: partial<Search['split']>({ heldOut: [] }),
      reproduced: (...args: Parameters<Search['reproduced']>): Search => {
        wholes.push(args[3] ?? true);
        return search;
      },
      seed: partial<Search['seed']>({
        replay: partial<Search['seed']['replay']>({
          is: (other: ReplayId) => other.equals(seedId),
        }),
      }),
      aim: partial<NonNullable<Search['aim']>>({
        reproduction: null,
        provesOnCanary: false,
        gate: 'yes',
        isPatternTask: (task: TaskId) => task.equals(own),
      }),
      scoredPattern: partial<NonNullable<Search['aim']>>({
        reproduction: null,
        provesOnCanary: false,
        gate: 'yes',
        isPatternTask: (task: TaskId) => task.equals(own),
      }),
    });
    const ended = { at: null as Date | null };
    const seed = partial<Replay>({
      id: seedId,
      searchId: search.id,
      outcome: () =>
        partial<ReplayOutcome>({
          id: seedId,
          endedAt: ended.at,
          entries: [1, 2].map((repeat) =>
            partial<ReplayOutcome['entries'][number]>({
              taskId: own,
              repeat,
              hasEnded: true,
              claimMarking: false,
            }),
          ),
        }),
    });
    const progress = new RecordSearchProgress(
      partial<SearchRepository>({
        find: async () => search,
        locked: async () => search,
      }),
      partial<ReplayRepository>({
        find: async () => seed,
        ofSearch: async () => [seed],
      }),
      partial<SetHealths>({}),
      partial<ReplayCalibrations>({}),
      partial<SignalledReplays>({
        of: async () => [
          { taskId: own, shown: true },
          { taskId: own, shown: true },
        ],
      }),
      partial<SearchThresholds>({}),
      IDS,
      CLOCK,
      TRANSACTION,
    );
    const concluded = partial<ReplayEntryConcluded>({ replayId: seedId });

    await progress.entryConcluded(concluded);
    ended.at = new Date();
    await progress.entryConcluded(concluded);

    expect(wholes).toEqual([false, false, true, true]);
  });
});
