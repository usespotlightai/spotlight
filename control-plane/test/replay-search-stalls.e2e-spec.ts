import { randomUUID } from 'node:crypto';

import { EventOutbox } from '@platform/events/event-outbox';
import { fieldOf } from '@platform/json/field-of';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { QUIET } from '@replays/application/services/replays.fake-spec';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { BY } from '@replays/domain/replays.fake-spec';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { DrizzleSearchJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import { RunStopRequested } from '@runs/domain/events/run-stop-requested.event';
import { TEAM_DELETED } from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { present } from '@shared-kernel/domain/present.fake-spec';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  NOTICES,
  type NoticesPort,
} from '@work/application/ports/notices.port';
import { OfferNamingAgents } from '@work/application/services/offer-naming-agents.service';
import { eq, inArray } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { type Answer, type Problem, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  bearing,
  claimed,
  createSet,
  DELIVERY,
  db,
  delivered,
  drained,
  endedSearchRun,
  entryOf,
  fiveTasks,
  http,
  type InboxEntry,
  leasedSearchRun,
  liveBlock,
  openSearchFlow,
  owner,
  POLISH,
  proposing,
  replayEnded,
  replayRow,
  searchOf,
  searchRow,
  searchRunsOf,
  searchState,
  startSearch,
  subscriberDone,
  team,
  teamNotices,
  WITHIN,
} from './support/search-flow';

openSearchFlow();

const freshTasks = async () => {
  const tasks = [];

  for (let each = 0; each < 5; each += 1) {
    tasks.push(await anOriginal());
  }

  return tasks;
};

// Stops a search while the event lane is behind: nobody hears that it ended.
const stoppedUnheard = async (
  id: string,
  stop = (search: Search) => search.turnOff(new Date()),
  alongside: (
    replays: DrizzleReplayRepository,
  ) => Promise<void> = async () => {},
): Promise<void> => {
  const context = new DrizzleContext(db);
  const unheard = { dispatch: async () => {} };
  const searches = new DrizzleSearchRepository(
    context,
    unheard,
    new DrizzleSearchJudgeSpends(context),
  );
  const replays = new DrizzleReplayRepository(
    context,
    unheard,
    new DrizzleReplayOutcomes(context),
    QUIET,
  );

  await context.inTransaction(async () => {
    const found = present(await searches.locked(SearchId.of(id)));

    await searches.save(stop(found));
    await alongside(replays);
  });
};

const runsNamed = async (ids: readonly string[]) =>
  db
    .select({
      id: schema.run.id,
      state: schema.run.state,
      stopRequestedAt: schema.run.stopRequestedAt,
    })
    .from(schema.run)
    .where(inArray(schema.run.id, [...ids]));

const severalQueuedOf = (replayId: ReplayId): Promise<readonly RunId[]> =>
  eventually(async () => {
    await app.get(DispatchReplayRuns).processDue();
    const replay = await app.get(DrizzleReplayRepository).find(replayId);
    const runs = replay?.runsInFlight ?? [];
    const queued = await runsNamed(runs.map((each) => each.value));

    return runs.length > 1 && queued.length === runs.length ? runs : null;
  }, WITHIN);

// The cancellations that Spotlight records of its runs while the work is done, by run.
const cancelsRecordedIn = async (
  work: () => Promise<unknown>,
): Promise<ReadonlyMap<string, readonly string[]>> => {
  const recording = vi.spyOn(app.get(EventOutbox), 'dispatch');

  await work();

  const events = recording.mock.calls
    .flatMap(([each]) => each)
    .filter(
      (each) =>
        each instanceof RunCancelled || each instanceof RunStopRequested,
    );

  recording.mockRestore();

  return new Map(
    events.map((each) => [
      each.runId.value,
      events
        .filter((other) => other.runId.equals(each.runId))
        .map((other) => other.kind),
    ]),
  );
};

describe('a search for a better station config, when it stalls or loses its station', () => {
  it('looks into why once two iterations in a row came to nothing, takes a cause for each failing searched task and none for a held-out one, ends stalled and advises the team once on the causes outside the config', async () => {
    await createSet(fiveTasks);
    const noticedBefore = (await teamNotices()).map((each) => each.id);
    const ownNotices = async () =>
      (await teamNotices()).filter((each) => !noticedBefore.includes(each.id));
    const { id, seedReplayId } = await startSearch({
      iterations: 4,
      ceiling: 20,
    });

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(seedReplayId)).toBe('finished');

    await endedSearchRun(await leasedSearchRun(id, 1), true);
    await endedSearchRun(await leasedSearchRun(id, 2), true);

    const reflecting = await leasedSearchRun(id, 3);
    const looking = await searchOf(id);
    const reflection = looking.iterations[2]?.reflection;
    const searchedTasks = looking.split.searched.map((each) => each.taskId);
    const heldOutTasks = looking.split.heldOut.map((each) => each.taskId);

    expect(looking.state).toBe('searching');
    expect(looking.iterations.map((each) => each.kind)).toEqual([
      'propose',
      'propose',
      'reflect',
    ]);
    expect(reflection?.tasks.map((each) => each.taskId).sort()).toEqual(
      [...searchedTasks].sort(),
    );
    expect(reflection?.endedSearch).toBe(false);

    const [first, second, third] = reflection?.tasks ?? [];
    const causing = (taskId: string, cause: string, suggestion?: string) =>
      bearing(reflecting.token).post(
        `/api/runs/${reflecting.runId}/failure-causes`,
        {
          taskId,
          cause,
          evidence: `The replay of ${taskId} shows the ${cause} at fault.`,
          ...(nonEmpty(suggestion) ? { suggestion } : {}),
        },
      );

    const heldOut = (await causing(heldOutTasks[0], 'task').expect(
      404,
    )) as Answer<Problem>;
    const unknown = (await causing('task_unknown', 'task').expect(
      404,
    )) as Answer<Problem>;

    expect(heldOut.body.detail.replace(heldOutTasks[0], '<task>')).toBe(
      unknown.body.detail.replace('task_unknown', '<task>'),
    );
    await causing(first.taskId, 'luck').expect(422);
    await proposing(reflecting, {
      name: 'late',
      hypothesis: 'Proposed while looking into why.',
      station: await liveBlock(),
    }).expect(409);

    await causing(first.taskId, 'config').expect(201);
    expect(
      (
        await causing(
          first.taskId,
          'judge',
          'Drop the claim that requires tests.',
        ).expect(201)
      ).body,
    ).toEqual({
      taskId: first.taskId,
      cause: 'judge',
      replayRunId: first.replayRunId,
    });
    await causing(second.taskId, 'task', 'Take it out of the set.').expect(201);
    await causing(third.taskId, 'check').expect(201);

    await endedSearchRun(reflecting);
    await eventually(
      async () => (await searchState(id)) === 'finished',
      WITHIN,
    );

    const stalled = await searchOf(id);
    const looked = stalled.iterations[2]?.reflection;

    expect(stalled.stopReason).toBe('stalled');
    expect(stalled.iterations).toHaveLength(3);
    expect(looked?.endedSearch).toBe(true);
    expect(looked?.result).toBe('no-config-cause');
    expect(
      looked?.causes.map((each) => [each.taskId, each.cause, each.replayRunId]),
    ).toEqual([
      [first.taskId, 'judge', first.replayRunId],
      [second.taskId, 'task', second.replayRunId],
      [third.taskId, 'check', third.replayRunId],
    ]);
    expect(
      (await replayRow(seedReplayId))?.id === seedReplayId &&
        (await entryOf(first.replayRunId))?.replayId,
    ).toBe(seedReplayId);

    const notice = await eventually(
      async () => (await ownNotices())[0] ?? null,
      WITHIN,
    );

    expect(notice).toMatchObject({
      kind: 'notice',
      teamId: team.teamId.value,
      form: 'advice',
      headline:
        'Issues outside the configuration blocked the search for the Build station',
      link: `lines/${DELIVERY}/stations/${BUILD}`,
      linkLabel: 'Open the station',
      externalLink: null,
      unread: true,
      resolved: false,
    });
    expect(notice.points).toEqual([
      expect.stringMatching(
        /^“Drain (the )?queue[^”]*”: the cause is the judge\. Drop the claim that requires tests\. Update the judge’s claims\.$/,
      ),
      expect.stringMatching(
        /^“Drain (the )?queue[^”]*”: the cause is the task itself\. Take it out of the set\. Spotlight takes the task out of the replay set\.$/,
      ),
      expect.stringMatching(
        /^“Drain (the )?queue[^”]*”: the cause is the check\. .* Fix the station’s check\.$/,
      ),
    ]);
    expect(notice.points.join('\n')).not.toContain(first.taskId);
    expect(await ownNotices()).toHaveLength(1);

    await http()
      .post(`/api/workspaces/${team.slug}/inbox/notices/${notice.id}/resolve`)
      .set(TEST_USER_HEADER, randomUUID())
      .expect(404);
    await owner()
      .post(`/api/workspaces/elsewhere/inbox/notices/${notice.id}/resolve`)
      .expect(404);
    await owner()
      .post(`/api/workspaces/${team.slug}/inbox/notices/${notice.id}/resolve`)
      .expect(204);

    const resolved = bodyOf<{ readonly items: InboxEntry[] }>(
      await owner()
        .get(`/api/workspaces/${team.slug}/inbox?state=resolved`)
        .expect(200),
    ).items.find((each) => each.id === notice.id);

    expect(resolved).toMatchObject({ unread: false, resolved: true });

    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);

    await db
      .update(schema.notice)
      .set({ createdAt: longAgo, resolvedAt: longAgo })
      .where(eq(schema.notice.id, notice.id));

    expect(
      bodyOf<{ readonly items: InboxEntry[] }>(
        await owner().get(`/api/workspaces/${team.slug}/inbox`).expect(200),
      ).items.some((each) => each.id === notice.id),
    ).toBe(false);
    expect(
      bodyOf<{ readonly items: InboxEntry[] }>(
        await owner()
          .get(`/api/workspaces/${team.slug}/inbox?state=resolved`)
          .expect(200),
      ).items.some((each) => each.id === notice.id),
    ).toBe(true);
  }, 120_000);

  it('searches on once looking into why it stalled finds a cause the config can fix, and tells the team nothing when it ends with no pull request', async () => {
    await createSet(await freshTasks());
    const noticedBefore = (await teamNotices()).map((each) => each.id);
    const { id, seedReplayId } = await startSearch({
      iterations: 4,
      ceiling: 20,
    });

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(seedReplayId)).toBe('finished');

    await endedSearchRun(await leasedSearchRun(id, 1), true);
    await endedSearchRun(await leasedSearchRun(id, 2), true);

    const reflecting = await leasedSearchRun(id, 3);
    const failing = firstOf(
      (await searchOf(id)).iterations[2]?.reflection?.tasks ?? [],
    );

    await bearing(reflecting.token)
      .post(`/api/runs/${reflecting.runId}/failure-causes`, {
        taskId: failing?.taskId,
        cause: 'config',
        evidence: 'It never ran the migrations the prompt leaves out.',
        suggestion: 'Tell it to run migrations first.',
      })
      .expect(201);
    await endedSearchRun(reflecting);

    const next = await leasedSearchRun(id, 4);
    const goingOn = await searchOf(id);

    expect(goingOn.state).toBe('searching');
    expect(goingOn.iterations.map((each) => each.kind)).toEqual([
      'propose',
      'propose',
      'reflect',
      'propose',
    ]);
    expect(goingOn.iterations[2]?.reflection?.endedSearch).toBe(false);
    expect(goingOn.iterations[2]?.reflection?.result).toBe('continued');
    const briefed = fieldOf(
      (await searchRunsOf(id)).find((each) => each.id === next.runId)?.spec,
      'briefing',
    );

    expect(briefed).toContain('Suggested: Tell it to run migrations first.');

    await endedSearchRun(next, true);
    await eventually(
      async () => (await searchState(id)) === 'finished',
      WITHIN,
    );

    expect((await searchRow(id))?.stopReason).toBe('iterations-spent');

    expect(
      await eventually(async () => (await searchOf(id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'declined' });
    await eventually(
      async () =>
        subscriberDone('replays.advise-on-search-stalled-outside-config'),
      WITHIN,
    );
    expect(
      (await teamNotices()).filter((each) => !noticedBefore.includes(each.id)),
    ).toEqual([]);
  }, 120_000);

  it('stops once its station leaves its line', async () => {
    const originals = [];
    for (let each = 0; each < 5; each += 1) {
      originals.push(await anOriginal(POLISH));
    }
    await createSet(originals, POLISH);
    const { id, seedReplayId } = await startSearch(
      { iterations: 1, ceiling: 20 },
      POLISH,
    );
    const line = bodyOf<{
      version: number;
      definition: { stations: { key: string }[] };
    }>(await owner().get(`/api/v1/resources/lines/${DELIVERY}`).expect(200));

    await owner()
      .put(
        `/api/v1/resources/lines/${DELIVERY}`,
        {
          ...line.definition,
          stations: line.definition.stations.filter(
            (each) => each.key !== 'polish',
          ),
        },
        line.version,
      )
      .expect(200);

    await eventually(async () => (await searchState(id)) === 'stopped', WITHIN);

    expect((await searchRow(id))?.stopReason).toBe('station-gone');
    expect(await replayEnded(seedReplayId)).not.toBe('running');
  }, 120_000);

  it('stops its agent at the next look once it was stopped, though all its replays ended and nobody heard that it did', async () => {
    await createSet(await freshTasks());
    const { id, seedReplayId } = await startSearch({
      iterations: 1,
      ceiling: 20,
    });

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(seedReplayId)).toBe('finished');

    const agent = await leasedSearchRun(id, 1);

    const cancels = await cancelsRecordedIn(async () => {
      await stoppedUnheard(id);
      await app.get(AdvanceSearches).processDue();
      await app.get(AdvanceSearches).processDue();
    });
    const [stopping] = await runsNamed([agent.runId]);

    expect(stopping.state).toBe('claimed');
    expect(stopping.stopRequestedAt).not.toBeNull();

    expect(cancels.get(agent.runId)).toEqual(['run.stop-requested']);

    await endedSearchRun(agent, true);
  }, 120_000);

  it('stops the runs of its replays at the next look, each once, also when the news that a replay stopped is heard at the same time', async () => {
    await createSet(await freshTasks());
    const { id, seedReplayId } = await startSearch({
      iterations: 1,
      ceiling: 20,
    });
    const seed = ReplayId.of(seedReplayId);
    const replays = app.get(DrizzleReplayRepository);
    const inFlight = await severalQueuedOf(seed);
    const names = inFlight.map((each) => each.value);
    const running = present(await claimed());

    expect(names).toContain(running.runId);

    const replay = present(await replays.find(seed));
    const stopped = new ReplayStopped(
      replay.id,
      replay.workspaceId,
      replay.teamId,
      inFlight,
    );

    const cancels = await cancelsRecordedIn(async () => {
      await stoppedUnheard(id);
      await Promise.all([
        app.get(AdvanceSearches).processDue(),
        app.get(CancelReplayRuns).stopped(stopped),
        app.get(CancelReplayRuns).stopped(stopped),
      ]);
    });

    for (const run of await runsNamed(names)) {
      const claimedRun = run.id === running.runId;

      expect(run.state).toBe(claimedRun ? 'claimed' : 'cancelled');
      expect(run.stopRequestedAt === null).toBe(!claimedRun);
      expect(cancels.get(run.id)).toEqual([
        claimedRun ? 'run.stop-requested' : 'run.cancelled',
      ]);
    }

    await endedSearchRun(running, true);
    expect(await replayEnded(seedReplayId)).toBe('stopped');
  }, 120_000);

  it('stops the runs of a replay at its ceiling once a person stopped it, each once, at a later look when the first one failed, and the replay keeps its end', async () => {
    await createSet(await freshTasks());
    const { id, seedReplayId } = await startSearch({
      iterations: 1,
      ceiling: 20,
    });
    const seed = ReplayId.of(seedReplayId);
    const replays = app.get(DrizzleReplayRepository);
    const inFlight = await severalQueuedOf(seed);
    const names = inFlight.map((each) => each.value);
    const running = present(await claimed());

    expect(names).toContain(running.runId);

    const cancelling = app.get(CancelReplayRuns);
    const ofReplay = cancelling.ofReplay.bind(cancelling);
    let failed = false;
    const failing = vi
      .spyOn(cancelling, 'ofReplay')
      .mockImplementation(async (replay, runs) => {
        if (!failed && replay.id.equals(seed)) {
          failed = true;
          throw new Error('The database is busy');
        }

        await ofReplay(replay, runs);
      });

    const cancels = await cancelsRecordedIn(async () => {
      // Nobody hears that it reached its ceiling, nor that its search stopped.
      await stoppedUnheard(
        id,
        (search) => search.stop(new Date(), BY),
        async (unheard) =>
          unheard.save(
            present(await unheard.locked(seed)).spentSoFarAt(
              Money.of(20, 'USD'),
              Money.of(20, 'USD'),
              new Date(),
            ),
          ),
      );

      await app.get(AdvanceSearches).processDue();
      expect(failed).toBe(true);

      await Promise.all([
        app.get(AdvanceSearches).processDue(),
        app.get(AdvanceSearches).processDue(),
      ]);
      await app.get(AdvanceSearches).processDue();
    });

    failing.mockRestore();

    for (const run of await runsNamed(names)) {
      const claimedRun = run.id === running.runId;

      expect(run.state).toBe(claimedRun ? 'claimed' : 'cancelled');
      expect(run.stopRequestedAt === null).toBe(!claimedRun);
      expect(cancels.get(run.id)).toEqual([
        claimedRun ? 'run.stop-requested' : 'run.cancelled',
      ]);
    }

    await endedSearchRun(running, true);
    expect((await replays.find(seed))?.current).toBe('ceiling-reached');
  }, 120_000);

  it('is deleted with its team and its search schedules, cancelling its active agent run', async () => {
    await createSet(await freshTasks());
    const { id, seedReplayId } = await startSearch({
      iterations: 2,
      ceiling: 20,
    });

    await drained(() => ({ score: 4, cost: 0.1 }));
    expect(await replayEnded(seedReplayId)).toBe('finished');
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      return (await searchRunsOf(id)).some((each) => each.state === 'queued');
    }, WITHIN);

    const agentRun = firstOf(await searchRunsOf(id));
    const notices = () =>
      db
        .select({ id: schema.notice.id, form: schema.notice.form })
        .from(schema.notice)
        .where(eq(schema.notice.teamId, team.teamId.value));

    await app.get<NoticesPort>(NOTICES).create({
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      addressee: null,
      form: 'advice',
      subject: `search ${id}`,
      link: 'insights',
      linkLabel: 'Open Insights',
      externalLink: null,
      headline: 'The search stalled',
      points: [],
      autoResolve: false,
      cameBackAt: null,
    });
    await app.get(OfferNamingAgents).everywhere();

    const before = await notices();

    expect(before.map((each) => each.form)).toEqual(
      expect.arrayContaining(['advice', 'name-agent']),
    );

    await delivered({
      kind: TEAM_DELETED,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      key: 'core',
    } as DomainEvent);

    expect(await searchRow(id)).toBeUndefined();
    // Only the news that the team is gone is delivered here. Identity still has the team, so the clock can offer it to name an agent again.
    expect(
      (await notices()).filter(
        (each) =>
          each.form !== 'name-agent' ||
          before.some((earlier) => earlier.id === each.id),
      ),
    ).toEqual([]);
    await eventually(
      async () =>
        (
          await db
            .select()
            .from(schema.configPullRequest)
            .where(eq(schema.configPullRequest.teamId, team.teamId.value))
        ).length === 0,
      WITHIN,
    );
    await eventually(
      async () => (await replayRow(seedReplayId)) === undefined,
      WITHIN,
    );
    await eventually(
      async () =>
        (
          await db
            .select()
            .from(schema.stationSearchSchedule)
            .where(eq(schema.stationSearchSchedule.teamId, team.teamId.value))
        ).length === 0,
      WITHIN,
    );
    await eventually(
      async () =>
        (
          await db
            .select({ state: schema.run.state })
            .from(schema.run)
            .where(inArray(schema.run.id, [agentRun?.id ?? '']))
        )[0]?.state !== 'queued',
      WITHIN,
    );
  }, 120_000);
});
