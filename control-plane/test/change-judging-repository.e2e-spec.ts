import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { QUIET } from '@replays/application/services/replays.fake-spec';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import {
  aReplay,
  JUDGE,
  later,
  NOW,
  replayedAs,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleChangeJudgingRepository } from '@replays/infrastructure/persistence/drizzle/repositories/change-judging.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let judgings: DrizzleChangeJudgingRepository;

const askOf = (runId: RunId) => ({
  runId,
  workspaceId: STATION.workspaceId,
  teamId: STATION.teamId,
  criteria: JUDGE,
  reference: RunId.of('run_accepted'),
  referenceStacks: [],
  now: NOW,
});

beforeAll(async () => {
  database = await openDatabase('change_judging_repository');
  judgings = new DrizzleChangeJudgingRepository(
    new DrizzleContext(database.db),
    { dispatch: async () => {} },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the pending judgings among those asked for', () => {
  it('leaves out one that is done, and another judging of the same run', async () => {
    const waiting = RunId.of(randomUUID());
    const done = RunId.of(randomUUID());

    await judgings.add(
      ChangeJudging.requested({ ...askOf(waiting), judgedBy: null })
        .leaseJob(NOW)
        .waitJob(NOW),
    );
    await judgings.add(
      ChangeJudging.ownWork({ ...askOf(waiting), judgedBy: 'judge_1' }),
    );
    await judgings.add(
      ChangeJudging.requested({ ...askOf(done), judgedBy: null })
        .leaseJob(NOW)
        .failed(JudgingFailure.of('judge-changed', NOW)),
    );

    const found = await judgings.pendingOf([
      { runId: waiting, judging: 1 },
      { runId: done, judging: 1 },
    ]);

    expect(found).toHaveLength(1);
    expect(found[0]?.awaitedRound(NOW)).toMatchObject({
      runId: waiting,
      judging: 1,
      attempt: 1,
    });
    expect(await judgings.pendingOf([])).toEqual([]);
  });
});

describe('the judge a judging is asked of', () => {
  it('is kept from the asking, and from its first session where none was named', async () => {
    const named = RunId.of(randomUUID());
    const unnamed = RunId.of(randomUUID());

    await judgings.add(
      ChangeJudging.requested({ ...askOf(named), judgedBy: 'judge_1' }),
    );
    await judgings.add(
      ChangeJudging.requested({ ...askOf(unnamed), judgedBy: null }),
    );
    await judgings.save(
      present(await judgings.of(unnamed, 1))
        .leaseJob(NOW)
        .judgedOn('judge_1', NOW)
        .waitJob(NOW),
    );

    for (const run of [named, unnamed]) {
      const read = present(await judgings.of(run, 1));

      expect(read.judgedBy).toBe('judge_1');
      expect(read.judgedOn('judge_2', NOW).failure?.code).toBe('judge-changed');
    }
  });
});

describe('the second judgings of a line whose verdict is out', () => {
  it('counts those asked for since, and no first judging, judged run or other line', async () => {
    const context = new DrizzleContext(database.db);
    const replay = replayedAs(
      aReplay({ id: randomUUID(), count: 3 }),
      () => 'completed',
      1,
      'USD',
      undefined,
      () => RunId.of(randomUUID()),
    );
    const [asked, judged, askedBefore] = replay.entries.map((each) =>
      present(each.run),
    );

    await new DrizzleReplayRepository(
      context,
      { dispatch: async () => {} },
      new DrizzleReplayOutcomes(context),
      QUIET,
    ).add(replay);

    const first = (run: RunId | undefined) =>
      ChangeJudging.requested({ ...askOf(present(run)), judgedBy: null })
        .leaseJob(NOW)
        .recordJudgment(
          {
            judged: true,
            claimResults: JUDGE.claims.map(() => true),
            inapplicable: [],
            reasons: [],
            guidance: null,
            reference: true,
            question: 'change',
            model: 'judge/model',
          },
          NOW,
        );

    await judgings.add(first(asked));
    await judgings.add(first(asked).requeued('judge_1', NOW));
    await judgings.add(
      first(judged)
        .requeued('judge_1', NOW)
        .leaseJob(NOW)
        .failed(JudgingFailure.of('judge-changed', NOW)),
    );
    await judgings.add(first(askedBefore).requeued('judge_1', later(-1)));

    const { lineId } = STATION;
    const out = await judgings.secondJudgingsOut(lineId, later(-1));

    expect(out).toEqual([{ runId: asked, searchId: null }]);
    expect(await judgings.secondJudgingsOut(lineId, later(-2))).toHaveLength(2);
    expect(
      await judgings.secondJudgingsOut(LineId.of('line_other'), later(-2)),
    ).toEqual([]);
  });
});
