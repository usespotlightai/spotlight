import { randomUUID } from 'node:crypto';

import {
  STATION_DELETION_GUARD,
  type StationDeletionGuardPort,
} from '@lines/application/ports/station-deletion-guard.port';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { connected, entryOf, toolChanged } from './support/harness-events';
import { seedMemory } from './support/memories';
import {
  aDispatch,
  outcomeOf,
  RAN_IN,
  requestedByChat,
  requestedByTask,
} from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam, listSetUp } from './support/team';

const MINUTE = 60_000;
const NOW = Date.now();

const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

type Team = Awaited<ReturnType<typeof createTeam>>;

// A line of its own, so that all of it can go while the task stands elsewhere.
interface Place {
  readonly lineId: string;
  readonly stationId: string;
}

describe('the memories of a run whose station is deleted (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: Team;

  const aPerson = async (name: string): Promise<string> => {
    const id = randomUUID();

    await db
      .insert(schema.user)
      .values({ id, name, email: `${id}@example.com` });

    return id;
  };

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
  const deleted = async (place: Place, what: 'station' | 'line') => {
    const going =
      what === 'station'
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

    if (what === 'line') {
      await db.delete(schema.line).where(eq(schema.line.id, place.lineId));
    }

    await renumbered();
  };

  const ran = async (
    requested: ReturnType<typeof requestedByTask> & { lineId?: string },
    ordered: Pick<
      Parameters<typeof aDispatch>[0],
      'taskId' | 'stationId' | 'chatId'
    >,
  ): Promise<string> => {
    const runId = randomUUID();

    await db.insert(schema.run).values({
      id: runId,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
      ...requested,
      state: 'completed',
      ...outcomeOf('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
      createdAt: ago(15),
      ranIn: RAN_IN,
      startedAt: ago(14),
      firstStartedAt: ago(14),
      queuedMs: MINUTE,
      runningMs: 4 * MINUTE,
      endedAt: ago(10),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        ...ordered,
        repositories: ['acme/api'],
        orderedAt: ago(15),
        endedAt: ago(10),
      }),
    );

    return runId;
  };

  const ranAt = (
    { lineId, stationId }: Place,
    taskId = team.list.id.value,
  ): Promise<string> =>
    ran(
      {
        lineId,
        ...requestedByTask(taskId, { teamId: team.teamId.value }),
      },
      { taskId, stationId },
    );

  const ranInAChat = async (): Promise<string> => {
    const chatId = randomUUID();
    const teamId = team.teamId.value;

    await db.insert(schema.chat).values({
      id: chatId,
      workspaceId: team.workspaceId.value,
      teamId,
      startedById: team.owner.value,
      title: 'Planning',
      harness: 'dev',
    });

    return ran(requestedByChat(chatId, { teamId }), { chatId });
  };

  const remembering = (
    name: string,
    at: Partial<Parameters<typeof seedMemory>[1]> = {},
  ) =>
    seedMemory(db, {
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      name: `${name}-${randomUUID().slice(0, 8)}`,
      body: 'Uploads retry in the request, never from a queue.',
      stoodFrom: ago(60),
      ...at,
    });

  const recalled = async (runId: string): Promise<string> => {
    const memory = await remembering('recalled');

    await db.insert(schema.memoryUse).values({
      revisionId: memory.revisionId,
      runId,
      via: 'recalled',
      at: ago(12),
    });

    return memory.key;
  };

  const shownTo = async (viewer: string, teamId: string, runId: string) => {
    const answer = await served(app)
      .get(`/api/teams/${teamId}/runs/${runId}/memories`)
      .set(TEST_USER_HEADER, viewer);

    return {
      status: answer.status,
      recalled: bodyOf<{ recalled?: { key: string }[] }>(answer).recalled?.map(
        (each) => each.key,
      ),
    };
  };

  beforeAll(async () => {
    app = await openApp();
    db = app.get(DRIZZLE);
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `memories-${randomUUID().slice(0, 8)}`,
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  describe('as people see them', () => {
    let besides: { teamId: string; stationId: string };
    let colleague: string;
    let member: string;
    let guest: string;
    let elsewhere: Team;

    beforeAll(async () => {
      const tasks = app.get(DrizzleTaskRepository);
      const workspaceId = team.workspaceId.value;

      member = await aPerson('Bea');
      colleague = await aPerson('Cas');
      guest = await aPerson('Dee');
      await db.insert(schema.workspaceMember).values(
        [member, colleague].map((userId) => ({
          workspaceId,
          userId,
          role: 'member' as const,
        })),
      );
      const teamId = randomUUID();
      await db.insert(schema.team).values({
        id: teamId,
        workspaceId,
        key: 'besides',
        name: 'Besides',
        origin: 'configuration',
      });
      await db.insert(schema.teamMember).values([
        { workspaceId, teamId: team.teamId.value, userId: member },
        { workspaceId, teamId, userId: colleague },
      ]);
      const { stationId } = await listSetUp(db, tasks, {
        workspaceId,
        teamId,
        owner: colleague,
      });
      besides = { teamId, stationId: stationId.value };
      elsewhere = await createTeam(
        db,
        tasks,
        `elsewhere-${randomUUID().slice(0, 8)}`,
      );
    }, 60_000);

    const everybodySees = async (runId: string) => {
      const teams = {
        own: team.teamId.value,
        besides: besides.teamId,
        elsewhere: elsewhere.teamId.value,
      };
      const viewers = {
        owner: team.owner.value,
        member,
        colleague,
        guest,
        outsider: elsewhere.owner.value,
      };
      const seen: Record<string, Awaited<ReturnType<typeof shownTo>>> = {};

      for (const [who, viewer] of Object.entries(viewers)) {
        for (const [at, teamId] of Object.entries(teams)) {
          seen[`${who} at ${at}`] = await shownTo(viewer, teamId, runId);
        }
      }

      return seen;
    };

    it.each([
      { what: 'station' as const, moved: false },
      { what: 'line' as const, moved: false },
      { what: 'station' as const, moved: true },
      { what: 'line' as const, moved: true },
    ])(
      'are shown to the same people once its $what is deleted (its task moved to another team: $moved)',
      async ({ what, moved }) => {
        const place = await aPlace();
        const runId = await ranAt(place);
        const key = await recalled(runId);

        if (moved) {
          await db
            .update(schema.task)
            .set({ stationId: besides.stationId })
            .where(eq(schema.task.id, team.list.id.value));
        }

        try {
          const before = await everybodySees(runId);
          const allowed = Object.keys(before).filter(
            (each) => before[each].status === 200,
          );

          // Everybody in the workspace may read what its teams remember; nobody else, and nobody through another team.
          expect(allowed).toEqual([
            'owner at own',
            'member at own',
            'colleague at own',
          ]);
          expect(before['member at own'].recalled).toEqual([key]);

          await deleted(place, what);

          expect(await everybodySees(runId)).toEqual(before);
        } finally {
          await db
            .update(schema.task)
            .set({ stationId: team.stationId.value })
            .where(eq(schema.task.id, team.list.id.value));
        }
      },
      60_000,
    );
  });

  it('are shown for a run of a chat too, which has no line or station', async () => {
    const runId = await ranInAChat();
    const key = await recalled(runId);

    expect(await shownTo(team.owner.value, team.teamId.value, runId)).toEqual({
      status: 200,
      recalled: [key],
    });
  });

  it('are noted as read, also when the station went before the end of the run was heard', async () => {
    const [kept, gone] = [await aPlace(), await aPlace()];
    const [atKept, atGone] = [await ranAt(kept), await ranAt(gone)];
    const ofTeam = await remembering('of-the-team');
    const ofRepository = await remembering('of-a-repository', {
      repository: 'acme/api',
    });
    const ofElsewhere = await remembering('of-another-repository', {
      repository: 'acme/web',
    });
    const ofOtherStation = await remembering('of-another-station', {
      line: { key: 'kept', id: kept.lineId },
      station: { key: 'build', id: kept.stationId },
    });
    const ofStation = await remembering('of-the-station', {
      line: { key: 'gone', id: gone.lineId },
      station: { key: 'build', id: gone.stationId },
    });
    const all = [ofTeam, ofRepository, ofElsewhere, ofOtherStation, ofStation];

    for (const runId of [atKept, atGone]) {
      await db.insert(schema.runJournalEntry).values(
        [
          connected(),
          ...all.map((each, at) =>
            toolChanged({
              id: `toolu_${at}`,
              title: `Read .spotlight/memory/${each.key}.md`,
              kind: 'read',
              status: 'completed',
            }),
          ),
        ].map((each, at) => ({
          ...entryOf(at + 1, ago(13), each),
          runId,
          attempt: 1,
        })),
      );
    }

    await deleted(gone, 'line');
    await app.get(EventOutbox).record(
      (
        [
          [atKept, kept],
          [atGone, gone],
        ] as const
      ).map(([runId, { stationId }]): DispatchEndedIntegrationEvent => ({
        kind: DISPATCH_ENDED,
        runId,
        workspaceId: team.workspaceId.value,
        taskId: team.list.id.value,
        stationId,
        driver: 'line',
        handsOver: true,
        outcome: 'completed',
        failure: null,
        stopped: false,
      })),
    );
    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);

      const heard = await db
        .select()
        .from(schema.eventDelivery)
        .where(
          eq(schema.eventDelivery.subscriber, 'memory.record-memories-read'),
        );

      return heard.length === 2 && heard.every((each) => each.deliveredAt);
    }, 30_000);

    const readBy = async (runId: string) => {
      const uses = await db
        .select()
        .from(schema.memoryUse)
        .where(
          and(
            eq(schema.memoryUse.runId, runId),
            eq(schema.memoryUse.via, 'read'),
          ),
        );

      return all
        .filter((each) =>
          uses.some((use) => use.revisionId === each.revisionId),
        )
        .map((each) => each.key);
    };

    expect(await readBy(atKept)).toEqual([ofTeam.key, ofOtherStation.key]);
    expect(await readBy(atGone)).toEqual([
      ofTeam.key,
      ofRepository.key,
      ofStation.key,
    ]);
  }, 60_000);
});
