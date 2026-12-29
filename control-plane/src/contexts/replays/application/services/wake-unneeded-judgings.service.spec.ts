import {
  InMemoryChangeJudgings,
  InMemorySideBySideJudgings,
} from '@replays/application/services/judgings.fake-spec';
import { WakeUnneededJudgings } from '@replays/application/services/wake-unneeded-judgings.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import { SideBySideJudgingVersionConflictError } from '@replays/domain/exceptions/side-by-side-judging-version-conflict.error';
import { aSearch, BY, NOW } from '@replays/domain/replays.fake-spec';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { WAIT_MS } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const REPLAY = ReplayId.of('replay_1');
const RUNS = ['needed', 'left'].map((each) => RunId.of(each));
const STOPPED = aSearch().stop(NOW, BY);
const SEED_RUN = RunId.of('seed_run');
const LATER = new Date(NOW.getTime() + 1_000);

// Two judgings, and two comparisons with the seed's run, that wait for their judge, of which one is still needed.
const waking = async (search: Search = STOPPED) => {
  const judgings = new InMemoryChangeJudgings();
  const comparisons = new InMemorySideBySideJudgings();

  for (const runId of RUNS) {
    await judgings.add(
      ChangeJudging.requested({
        runId,
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
        reference: RunId.of('original_1'),
        referenceStacks: [],
        judgedBy: null,
        now: NOW,
      })
        .leaseJob(NOW)
        .waitJob(NOW),
    );
    await comparisons.add(
      SideBySideJudging.requested({
        runId,
        otherRunId: SEED_RUN,
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
        reference: RunId.of('original_1'),
        referenceStacks: [],
        judgedBy: null,
        now: NOW,
      })
        .leaseJob(NOW)
        .waitJob(NOW),
    );
  }

  const replay = partial<Replay>({
    awaitedJudgings: RUNS.map((runId) => ({ runId, judging: 1 as const })),
    awaitedComparisons: RUNS.map((runId) => ({ runId, otherRunId: SEED_RUN })),
  });
  let loaded = 0;
  const wake = new WakeUnneededJudgings(
    {
      find: async (id) => (id.equals(REPLAY) ? replay : null),
      ofSearch: async (id) => {
        loaded += 1;

        return id.equals(search.id) ? [replay] : [];
      },
    },
    { find: async (id) => (id.equals(search.id) ? search : null) },
    judgings,
    comparisons,
    {
      needed: async (run) => run.value === 'needed',
      comparisonNeeded: async (run) => run.value === 'needed',
    },
    { now: () => LATER, sleep: async () => {} },
  );
  const dueAt = async () =>
    Promise.all(
      RUNS.map(async (run) =>
        present(await judgings.of(run, 1)).job?.nextAttemptAt?.getTime(),
      ),
    );

  const comparisonsDueAt = async () =>
    Promise.all(
      RUNS.map(async (run) =>
        present(
          await comparisons.of(run, SEED_RUN),
        ).job?.nextAttemptAt?.getTime(),
      ),
    );

  return {
    wake,
    judgings,
    comparisons,
    dueAt,
    comparisonsDueAt,
    loaded: () => loaded,
  };
};

const LOOKED_AT = NOW.getTime() + WAIT_MS;

describe('WakeUnneededJudgings', () => {
  it.each([
    ['its replay', (wake: WakeUnneededJudgings) => wake.ofReplay(REPLAY)],
    ['its search', (wake: WakeUnneededJudgings) => wake.ofSearch(STOPPED.id)],
  ])(
    'makes a waiting judging nobody needs due now, by %s, and leaves one that is needed',
    async (_by, wakes) => {
      const { wake, dueAt } = await waking();

      await wakes(wake);

      expect(await dueAt()).toEqual([LOOKED_AT, LATER.getTime()]);
    },
  );

  it('makes a waiting comparison nobody reads due now, by its search, and leaves one that is needed or looked at just now', async () => {
    const { wake, comparisons, comparisonsDueAt } = await waking();
    const { save } = comparisons;
    comparisons.save = async () => {
      throw new SideBySideJudgingVersionConflictError('left', 'seed_run');
    };

    await wake.ofSearch(STOPPED.id);
    expect(await comparisonsDueAt()).toEqual([LOOKED_AT, LOOKED_AT]);

    comparisons.save = save;
    await wake.ofSearch(STOPPED.id);
    expect(await comparisonsDueAt()).toEqual([LOOKED_AT, LATER.getTime()]);
  });

  it.each(['judgings', 'comparisons'] as const)(
    'passes on any other error of saving its %s, so that the news comes again',
    async (which) => {
      const waited = await waking();
      waited[which].save = async () => {
        throw new Error('the database went away');
      };

      await expect(waited.wake.ofSearch(STOPPED.id)).rejects.toThrow(
        'the database went away',
      );
    },
  );

  it('loads no replays of a search that ended another way', async () => {
    const judgedAnew = aSearch().judgeChanged(NOW);
    const { wake, dueAt, loaded } = await waking(judgedAnew);

    await wake.ofSearch(judgedAnew.id);

    expect(loaded()).toBe(0);
    expect(await dueAt()).toEqual([LOOKED_AT, LOOKED_AT]);
  });

  it('leaves a judging that somebody looks at just now, and does nothing for a replay that is gone', async () => {
    const { wake, judgings, dueAt } = await waking();
    judgings.save = async () => {
      throw new ChangeJudgingVersionConflictError('left');
    };

    await wake.ofReplay(REPLAY);
    await wake.ofReplay(ReplayId.of('gone'));

    expect(await dueAt()).toEqual([LOOKED_AT, LOOKED_AT]);
  });
});
