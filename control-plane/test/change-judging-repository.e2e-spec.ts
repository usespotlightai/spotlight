import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import { JUDGE, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import { DrizzleChangeJudgingRepository } from '@replays/infrastructure/persistence/drizzle/repositories/change-judging.repository';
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
    await judgings.add(ChangeJudging.ownWork(askOf(waiting)));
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
