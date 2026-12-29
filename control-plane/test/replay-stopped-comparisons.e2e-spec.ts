import {
  ASSIST_SESSIONS,
  type AssistSessionsPort,
  type AssistWithdrawalsPort,
} from '@assist/application/ports/assist-sessions.port';
import { SIDE_BY_SIDE_JUDGE_SESSIONS } from '@replays/application/ports/side-by-side-judge-sessions.port';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import { pairRoundOf } from '@replays/infrastructure/judging/assist-rounds';
import { AssistSideBySideJudge } from '@replays/infrastructure/judging/assist-side-by-side-judge';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { eq, inArray, like, or } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  app,
  bearing,
  claimed,
  createSet,
  db,
  drained,
  entryOf,
  fiveTasks,
  finished,
  leasedSearchRun,
  liveBlock,
  openSearchFlow,
  oraclesForgotten,
  owner,
  proposing,
  replayEnded,
  replayRow,
  searchState,
  startSearch,
  teamPath,
  WITHIN,
} from './support/search-flow';

// Compared as in production: each comparison asks two assist sessions, whose runs wait for a runner.
openSearchFlow((module) =>
  module.overrideProvider(SIDE_BY_SIDE_JUDGE_SESSIONS).useFactory({
    factory: (sessions: AssistSessionsPort & AssistWithdrawalsPort) =>
      new AssistSideBySideJudge(sessions),
    inject: [ASSIST_SESSIONS],
  }),
);

// The news of the stop wakes the comparisons, which would be looked at again only a minute after they were.
const SOONER_THAN_A_LOOK = 45_000;

const compared = async (): Promise<void> => {
  await app.get(WorkSideBySideJudgings).processDue();
  await app.get(WorkSideBySideJudgings).idle();
};

const runsOf = async (replayId: string): Promise<string[]> =>
  (
    await db
      .select({ runId: schema.replayEntry.runId })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId))
  ).flatMap(({ runId }) => (runId === null ? [] : [runId]));

const comparisonsOf = (runs: readonly string[]) =>
  db
    .select()
    .from(schema.sideBySideJudging)
    .where(inArray(schema.sideBySideJudging.runId, [...runs]));

const sessionsComparing = (runs: readonly string[]) =>
  db
    .select()
    .from(schema.assistSession)
    .where(
      or(
        ...runs.map((each) =>
          like(schema.assistSession.key, `side-by-side-judging:${each}:%`),
        ),
      ),
    );

it('cancels the judges no runner took of a finished replay’s comparisons when a person stops the search, and lets the one under way end', async () => {
  // No judge is asked until every run of the replay ended: a runner would take it among them.
  const held = vi
    .spyOn(app.get(WorkSideBySideJudgings), 'processDue')
    .mockResolvedValue();

  await createSet(fiveTasks);
  await oraclesForgotten();
  const { id, seedReplayId } = await startSearch({
    iterations: 1,
    ceiling: 60,
  });

  await drained(() => ({ score: 5, cost: 0.1, edits: true }));
  expect(await replayEnded(seedReplayId)).toBe('finished');

  const agent = await leasedSearchRun(id, 1);
  const { replayId } = bodyOf<{ replayId: string }>(
    await proposing(agent, {
      name: 'in-order',
      hypothesis: 'Draining in order stops the stall.',
      station: { ...(await liveBlock()), prompt: 'Build it, in order.' },
    }).expect(201),
  );

  await drained(() => ({ score: 5, cost: 0.1, edits: true }));
  expect(await replayEnded(replayId)).toBe('finished');

  held.mockRestore();

  // Both judges of each comparison, queued.
  const runs = await runsOf(replayId);
  const sessions = await eventually(async () => {
    await compared();
    const comparisons = await comparisonsOf(runs);
    const found = await sessionsComparing(runs);

    return (
      comparisons.length > 1 &&
      found.length === 2 * comparisons.length &&
      found.every((each) => each.status === 'running') &&
      found
    );
  }, WITHIN);

  const judge = present(await claimed());
  const underWay = present(sessions.find((each) => each.runId === judge.runId));
  const waiting = sessions.filter((each) => each !== underWay);
  const reported = vi.spyOn(app.get<ErrorReportsPort>(ERROR_REPORTS), 'report');

  expect(await searchState(id)).toBe('searching');
  await owner().post(`${teamPath()}/searches/${id}/stop`).expect(204);

  const oneUnderWay = present(pairRoundOf(underWay)).runId.value;

  await eventually(async () => {
    await compared();
    return (await comparisonsOf(runs))
      .filter((each) => each.runId !== oneUnderWay)
      .every((each) => !each.pending);
  }, SOONER_THAN_A_LOOK);

  // Its other judge is cancelled too, so what this one answers makes no verdict. It ends its work all the same.
  await bearing(judge.token)
    .post(`/api/runs/${judge.runId}/assist-result`, {
      result: { preferred: 'tie', reasons: [{ text: 'Both.', hunks: [] }] },
    })
    .expect(200);
  await finished(judge, 5, 0.15);
  await eventually(async () => {
    await compared();
    return (await comparisonsOf(runs)).every((each) => !each.pending);
  }, WITHIN);

  const states = await db
    .select({ id: schema.run.id, state: schema.run.state })
    .from(schema.run)
    .where(
      inArray(
        schema.run.id,
        sessions.map((each) => each.runId),
      ),
    );

  expect(states.find((each) => each.id === judge.runId)?.state).toBe(
    'completed',
  );
  expect(
    states
      .filter((each) => each.state === 'cancelled')
      .map((each) => each.id)
      .sort(),
  ).toEqual(waiting.map((each) => each.runId).sort());
  expect(
    new Set((await comparisonsOf(runs)).map((each) => each.failure)),
  ).toEqual(new Set(['stopped-before-judging']));

  // Nobody asks again or is told, and the replay keeps its end.
  expect(await sessionsComparing(runs)).toHaveLength(sessions.length);
  await eventually(
    async () =>
      (await Promise.all(runs.map(entryOf))).every(
        (each) =>
          !each?.pairing || each.pairing.unpaired === 'stopped-before-judging',
      ),
    WITHIN,
  );
  expect((await replayRow(replayId))?.state).toBe('finished');
  expect(reported).not.toHaveBeenCalled();
}, 240_000);
