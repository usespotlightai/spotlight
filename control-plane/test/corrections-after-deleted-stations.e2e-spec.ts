import { randomUUID } from 'node:crypto';

import {
  STATION_DELETION_GUARD,
  type StationDeletionGuardPort,
} from '@lines/application/ports/station-deletion-guard.port';
import { AttributeCorrections } from '@maintenance/application/services/attribute-corrections.service';
import {
  RecordCorrections,
  type ReviewComment,
} from '@maintenance/application/services/record-corrections.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import {
  aDispatch,
  aTrial,
  outcomeOf,
  RAN_IN,
  requestedByTask,
} from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const START = '0'.repeat(40);
const BEFORE = 'a'.repeat(40);
const AFTER = 'b'.repeat(40);

const MINUTE = 60_000;
const NOW = Date.now();

const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

type Team = Awaited<ReturnType<typeof createTeam>>;

// A line of its own, so that all of it can go while the task stands on another.
interface Place {
  readonly lineId: string;
  readonly stationId: string;
}

type Going = 'nothing' | 'its station' | 'its whole line';

const GOING: readonly Going[] = ['nothing', 'its station', 'its whole line'];

// A correction counts for the run that did the work while its line can learn from it, or for none.
const COUNTS: Readonly<Record<Going, boolean>> = {
  nothing: true,
  'its station': true,
  'its whole line': false,
};

describe('corrections of work whose station is deleted (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: Team;
  let planned: Place;
  let built: Place;

  // As a saved line has them: positions without a gap, the completed station last.
  const renumbered = async (): Promise<void> => {
    await db.execute(sql`
      update station set position = placed.at - 1
      from (
        select id, row_number() over (
          partition by line_id order by kind = 'completed', position
        ) as at from station
      ) as placed
      where placed.id = station.id
    `);
  };

  const aPlace = async (): Promise<Place> => {
    const lineId = randomUUID();
    const stationId = randomUUID();
    const key = `line-${lineId.slice(0, 8)}`;
    const at = { workspaceId: team.workspaceId.value, lineId };

    await db.insert(schema.line).values({
      id: lineId,
      workspaceId: at.workspaceId,
      teamId: team.teamId.value,
      key,
      name: key,
    });
    await insertStations(db, [
      { ...at, id: stationId, key: 'build', name: 'Build', position: 1 },
      {
        ...at,
        id: randomUUID(),
        key: 'backlog',
        name: 'Backlog',
        position: 0,
        kind: 'backlog',
      },
      {
        ...at,
        id: randomUUID(),
        key: 'completed',
        name: 'Completed',
        position: 2,
        kind: 'completed',
      },
    ]);

    return { lineId, stationId };
  };

  // As a person deletes it: no task is at a station that goes, and its rows go in one step.
  const deleted = async (place: Place, what: Going): Promise<void> => {
    if (what === 'nothing') {
      return;
    }

    const going =
      what === 'its station'
        ? [place.stationId]
        : (
            await db
              .select({ id: schema.station.id })
              .from(schema.station)
              .where(eq(schema.station.lineId, place.lineId))
          ).map((each) => each.id);

    await app
      .get<StationDeletionGuardPort>(STATION_DELETION_GUARD)
      .release(going.map((each) => StationId.of(each)));
    await db.delete(schema.station).where(inArray(schema.station.id, going));

    if (what === 'its whole line') {
      await db.delete(schema.line).where(eq(schema.line.id, place.lineId));
    }

    await renumbered();
  };

  // A run of the team's task at the station, that ended on this commit of acme/api.
  const ranAt = async (
    { lineId, stationId }: Place,
    minutesAgo: number,
    commits: { readonly from: string; readonly to: string },
  ): Promise<string> => {
    const runId = randomUUID();
    const workspaceId = team.workspaceId.value;
    const teamId = team.teamId.value;
    const taskId = team.list.id.value;

    await db.insert(schema.run).values({
      id: runId,
      workspaceId,
      harness: 'dev',
      lineId,
      ...requestedByTask(taskId, { teamId }),
      state: 'completed',
      ...outcomeOf('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
        startingPoint: true,
      },
      createdAt: ago(minutesAgo),
      ranIn: RAN_IN,
      startedAt: ago(minutesAgo),
      firstStartedAt: ago(minutesAgo),
      startedFromCheckouts: [{ path: 'api', commit: commits.from }],
      startedFromArchiveId: randomUUID(),
      startedFromAttempt: 1,
      startedFromAt: ago(minutesAgo),
      endHeads: [{ path: 'api', commit: commits.to }],
      queuedMs: 0,
      runningMs: MINUTE,
      endedAt: ago(minutesAgo - 1),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId,
        teamId,
        taskId,
        stationId,
        orderedAt: ago(minutesAgo),
        endedAt: ago(minutesAgo - 1),
      }),
    );

    return runId;
  };

  // What the team's owner says on the task, as Maintenance hears of it.
  const saidOnTheTask = async (): Promise<void> => {
    const taskId = team.list.id;
    const position = await db.$count(
      schema.taskNote,
      eq(schema.taskNote.taskId, taskId.value),
    );

    await db.insert(schema.taskNote).values({
      taskId: taskId.value,
      position,
      station: 'Backlog',
      stationId: team.list.stationId.value,
      body: 'The queue must keep its order.',
      at: ago(5),
      voice: 'person',
      authorId: team.owner.value,
      kind: 'message',
    });
    await app.get(RecordCorrections).noted(taskId, position, 'message');
  };

  const kept = async () => ({
    corrections: (
      await db
        .select()
        .from(schema.correction)
        .where(eq(schema.correction.taskId, team.list.id.value))
    ).map(({ runId, stationId, lineId }) => ({ runId, stationId, lineId })),
    withoutRun: (
      await db
        .select({ reason: schema.correctionWithoutRun.reason })
        .from(schema.correctionWithoutRun)
        .where(eq(schema.correctionWithoutRun.taskId, team.list.id.value))
    ).map((each): string => each.reason),
  });

  beforeAll(async () => {
    app = await openApp();
    db = app.get(DRIZZLE);
  }, 60_000);

  beforeEach(async () => {
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `corrected-${randomUUID().slice(0, 8)}`,
    );
    planned = await aPlace();
    built = await aPlace();
  });

  afterAll(async () => {
    await app.close();
  });

  const expectedOf = (runId: string, going: Going) =>
    COUNTS[going]
      ? { corrections: [{ runId, ...built }], withoutRun: [] }
      : { corrections: [], withoutRun: ['line-gone'] };

  const commentedOn = async (head: string): Promise<ReviewComment> => {
    const pullRequest = `https://github.com/acme/api/pull/${Math.floor(Math.random() * 1_000_000)}`;

    await db
      .insert(schema.lineRepository)
      .values({ lineId: team.line.id.value, repository: 'acme/api' });
    await db.insert(schema.taskPullRequest).values({
      workspaceId: team.workspaceId.value,
      taskId: team.list.id.value,
      url: pullRequest,
      openedAt: ago(18),
    });
    const comment: ReviewComment = {
      workspaceId: team.workspaceId,
      pullRequest,
      repository: 'acme/api',
      commentId: 1,
      body: 'The queue must keep its order.',
      path: 'queue.ts',
      lines: null,
      outside: false,
      reviewedHead: head,
      at: ago(5),
    };

    await app.get(RecordCorrections).commented(comment);

    return comment;
  };

  describe.each(GOING)('once %s is deleted', (going) => {
    it('keeps what a person says about it', async () => {
      const runId = await ranAt(built, 20, { from: BEFORE, to: AFTER });

      await deleted(built, going);
      await saidOnTheTask();

      expect(await kept()).toEqual(expectedOf(runId, going));
    });

    it('holds nothing against an earlier run at another station', async () => {
      await ranAt(planned, 40, { from: START, to: BEFORE });
      const runId = await ranAt(built, 20, { from: BEFORE, to: AFTER });

      await deleted(built, going);
      await saidOnTheTask();

      expect(await kept()).toEqual(expectedOf(runId, going));
    });

    it('keeps a review comment about its commit, and holds it against no earlier run', async () => {
      await ranAt(planned, 40, { from: START, to: BEFORE });
      const runId = await ranAt(built, 20, { from: BEFORE, to: AFTER });

      await deleted(built, going);
      await commentedOn(AFTER);

      expect(await kept()).toEqual(expectedOf(runId, going));
    });

    it('counts one heard again only as it was recorded before', async () => {
      const runId = await ranAt(built, 20, { from: BEFORE, to: AFTER });
      const comment = await commentedOn(AFTER);

      await deleted(built, going);
      await app.get(RecordCorrections).commented(comment);

      expect(await kept()).toEqual({
        corrections: [{ runId, ...built }],
        withoutRun: [],
      });
    });

    it('leaves a correction recorded before with the run that did the work, when it is attributed again', async () => {
      await ranAt(planned, 40, { from: START, to: BEFORE });
      const runId = await ranAt(built, 20, { from: BEFORE, to: AFTER });

      await commentedOn(AFTER);
      const [{ id }] = await db
        .select({ id: schema.correction.id })
        .from(schema.correction)
        .where(eq(schema.correction.taskId, team.list.id.value));
      await db
        .insert(schema.unattributedCorrection)
        .values({ correctionId: id });

      await deleted(built, going);
      await app.get(AttributeCorrections).processDue();

      expect(await kept()).toEqual({
        corrections: [{ runId, ...built }],
        withoutRun: [],
      });
      expect(
        await db.$count(
          schema.unattributedCorrection,
          eq(schema.unattributedCorrection.correctionId, id),
        ),
      ).toBe(0);
    });
  });

  // Work never marks a replay as enqueued today; the second case keeps it out also if it did.
  it.each([
    ['as every replay is stored', false],
    ['also when it is marked as enqueued', true],
  ])(
    'counts for the run that did the work, not for a replay of it ordered later, %s',
    async (_, enqueued) => {
      const runId = await ranAt(built, 20, { from: BEFORE, to: AFTER });

      await db.insert(schema.dispatch).values({
        ...aTrial({
          runId: randomUUID(),
          basedOn: runId,
          workspaceId: team.workspaceId.value,
          teamId: team.teamId.value,
          taskId: team.list.id.value,
          stationId: planned.stationId,
          orderedAt: ago(10),
          endedAt: ago(9),
        }),
        enqueued,
      });
      await saidOnTheTask();

      expect(await kept()).toEqual(expectedOf(runId, 'nothing'));
    },
  );
});
