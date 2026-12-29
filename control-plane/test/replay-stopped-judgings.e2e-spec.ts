import {
  ASSIST_SESSIONS,
  type AssistSessionsPort,
  type AssistWithdrawalsPort,
} from '@assist/application/ports/assist-sessions.port';
import { CHANGE_JUDGE_SESSIONS } from '@replays/application/ports/change-judge-sessions.port';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { AssistChangeJudge } from '@replays/infrastructure/judging/assist-change-judge';
import { changeRoundOf } from '@replays/infrastructure/judging/assist-rounds';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { eq, inArray, like, or } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  app,
  bearing,
  claimed,
  createSet,
  db,
  entryOf,
  fiveTasks,
  finished,
  judged,
  openSearchFlow,
  owner,
  replayRow,
  searchOf,
  startSearch,
  teamNotices,
  teamPath,
  WITHIN,
} from './support/search-flow';

// Judged as in production: each judging is an assist session, whose run waits for a runner.
openSearchFlow((module) =>
  module.overrideProvider(CHANGE_JUDGE_SESSIONS).useFactory({
    factory: (sessions: AssistSessionsPort & AssistWithdrawalsPort) =>
      new AssistChangeJudge(sessions),
    inject: [ASSIST_SESSIONS],
  }),
);

// The news of the stop wakes the judging, which would be looked at again only a minute after it was.
const SOONER_THAN_A_LOOK = 45_000;

const sessionsJudging = async (runs: readonly string[]) =>
  db
    .select()
    .from(schema.assistSession)
    .where(
      or(
        ...runs.map((each) =>
          like(schema.assistSession.key, `change-judging:${each}:%`),
        ),
      ),
    );

const runNamed = async (id: string) =>
  present((await db.select().from(schema.run).where(eq(schema.run.id, id)))[0]);

const judgingOf = async (run: string) =>
  present(
    (
      await db
        .select()
        .from(schema.changeJudging)
        .where(eq(schema.changeJudging.runId, run))
    )[0],
  );

const claimedReplayRun = () =>
  eventually(async () => {
    await app.get(DispatchReplayRuns).processDue();

    return claimed();
  }, WITHIN);

it('cancels a judging whose judge no runner took yet when a person stops the search, and counts the one under way', async () => {
  await createSet(fiveTasks);
  const { id, seedReplayId } = await startSearch({
    iterations: 1,
    ceiling: 20,
  });
  const replayed = [await claimedReplayRun(), await claimedReplayRun()];
  const runs = replayed.map((each) => each.runId);

  for (const each of replayed) {
    expect((await entryOf(each.runId))?.replayId).toBe(seedReplayId);
    await finished(each, 5, 0.1);
  }

  // The judge's runs of both, queued.
  const sessions = await eventually(async () => {
    await judged();
    const found = await sessionsJudging(runs);

    return (
      found.length === 2 &&
      found.every((each) => each.status === 'running') &&
      found
    );
  }, WITHIN);

  // They go ahead of the replay's next runs, so a runner that asks gets one of them.
  const judge = present(await claimed());
  const underWay = present(sessions.find((each) => each.runId === judge.runId));
  const waiting = present(sessions.find((each) => each !== underWay));
  const judgedRunOf = (session: (typeof sessions)[number]) =>
    present(changeRoundOf(session)).runId.value;
  const reported = vi.spyOn(app.get<ErrorReportsPort>(ERROR_REPORTS), 'report');
  const noticed = (await teamNotices()).length;

  await owner().post(`${teamPath()}/searches/${id}/stop`).expect(204);
  await eventually(
    async () => (await replayRow(seedReplayId))?.state === 'stopped',
    WITHIN,
  );

  await eventually(async () => {
    await judged();
    return !(await judgingOf(judgedRunOf(waiting))).pending;
  }, SOONER_THAN_A_LOOK);

  expect((await runNamed(waiting.runId)).state).toBe('cancelled');
  expect((await runNamed(judge.runId)).state).toBe('claimed');
  expect((await runNamed(judge.runId)).stopRequestedAt).toBeNull();

  const reasons = [{ text: 'It drains the queue.', steps: [0], hunks: [] }];

  await bearing(judge.token)
    .post(`/api/runs/${judge.runId}/assist-result`, {
      result: {
        reference: { met: true, reasons },
        claims: [0, 1, 2, 3].map((index) => ({
          index,
          applies: true,
          met: true,
          reasons,
        })),
        guidance: '',
      },
    })
    .expect(200);
  await finished(judge, 5, 0.15);

  await eventually(async () => {
    await judged();
    return (await entryOf(judgedRunOf(underWay)))?.judging?.verdict;
  }, WITHIN);
  await eventually(
    async () =>
      (await entryOf(judgedRunOf(waiting)))?.judging?.unjudged ===
      'stopped-before-judging',
    WITHIN,
  );

  // The cancelled judge ends its session once, and nobody asks again or is told.
  await eventually(
    async () =>
      (await sessionsJudging(runs)).every((each) => each.runEndedAt !== null),
    WITHIN,
  );
  await judged();
  expect(
    (await sessionsJudging(runs))
      .map(({ runId, status, failure }) => ({ runId, status, failure }))
      .sort((one, other) => one.status.localeCompare(other.status)),
  ).toEqual([
    { runId: waiting.runId, status: 'failed', failure: 'run-failed' },
    { runId: judge.runId, status: 'submitted', failure: null },
  ]);
  expect(reported).not.toHaveBeenCalled();
  expect(await teamNotices()).toHaveLength(noticed);

  // What the judge under way cost is the search's, and the cancelled one cost nothing.
  const spends = await eventually(async () => {
    const found = await db
      .select()
      .from(schema.searchJudgeSpend)
      .where(
        inArray(
          schema.searchJudgeSpend.key,
          sessions.map((each) => each.key),
        ),
      );

    return found.length > 0 && found;
  }, WITHIN);

  expect(spends.map((each) => each.key)).toEqual([underWay.key]);
  expect((await searchOf(id)).state).toBe('stopped');
}, 180_000);
