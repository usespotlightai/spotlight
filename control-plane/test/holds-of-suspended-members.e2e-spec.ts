import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  LINE_MAPS,
  type LineMapsPort,
} from '@work/application/ports/line-maps.port';
import { ReleaseSuspendedHolds } from '@work/application/services/release-suspended-holds.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import {
  TASK_REPOSITORY,
  type TaskRepository,
} from '@work/domain/repositories/task.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { seatTeam } from './support/team';

const NOW = new Date('2026-12-29T09:00:00.000Z');

describe('tasks that a member without access holds from a chat (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let tasks: TaskRepository;
  let line: LineMap;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  const workspaceId = `held-${randomUUID().slice(0, 8)}`;
  const lineId = `${workspaceId}-line`;

  const suspension = () =>
    `/api/workspaces/${workspaceId}/members/${seat.member}/suspension`;

  const added = async (by: string, from: 'a chat' | 'the task') => {
    const at = present(line.stationKeyed(StationKey.of('build'))).id;
    const person = UserId.of(by);
    const id = randomUUID();
    const firstRun = RunId.of(randomUUID());
    const title = TaskTitle.of(`Held from ${from}`);
    const task =
      from === 'a chat'
        ? Task.openedInChat({
            ledFromOutside: false,
            line,
            at,
            title,
            description: null,
            branch: Branch.of(`fix/${id}`),
            defaultBranch: Branch.of('main'),
            rank: TaskRank.of('i'),
            by: person,
            members: TeamMembers.of([person]),
            chat: ChatId.of(randomUUID()),
            hold: HoldId.of(randomUUID()),
            now: NOW,
            newId: () => id,
          })
        : Task.add({
            line,
            at,
            title,
            rank: TaskRank.of('i'),
            now: NOW,
            newId: () => id,
          })
            .assignRun(firstRun, line)
            .heldOnMessage(
              firstRun,
              {
                id: HoldId.of(randomUUID()),
                members: TeamMembers.of([person]),
                line,
                currentRunStarted: false,
                at: NOW,
              },
              {
                line,
                body: TaskNoteBody.of('Let me look.'),
                at: NOW,
                voice: Voice.person(person),
              },
              at,
              {
                person,
                team: TeamStanding.of({
                  seesTeam: true,
                  actsOnTeam: true,
                  memberOfTeam: true,
                }),
                actors: everybodyActs,
              },
            );

    await tasks.add(task);

    return task.id;
  };

  const read = async (id: Task['id']) => present(await tasks.find(id));

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    tasks = app.get<TaskRepository>(TASK_REPOSITORY);
    seat = await seatTeam(db, workspaceId);
    await db.insert(schema.line).values({
      id: lineId,
      workspaceId,
      teamId: workspaceId,
      key: 'default',
      name: 'Default',
    });
    await insertStations(
      db,
      (
        [
          ['backlog', 'backlog'],
          ['build', undefined],
          ['completed', 'completed'],
        ] as const
      ).map(([key, kind], position) => ({
        id: `${lineId}-${key}`,
        workspaceId,
        lineId,
        key,
        name: key,
        position,
        ...(kind ? { kind } : { harness: 'dev' }),
      })),
    );
    line = present(
      firstOf(
        await app.get<LineMapsPort>(LINE_MAPS).ofTeam(TeamId.of(workspaceId)),
      ),
    );
  });

  afterAll(async () => {
    await seat.unseat();
    await app.close();
  });

  it('go back to the line when the member is suspended, and the others stay', async () => {
    const held = await added(seat.member, 'a chat');
    const heldThere = await added(seat.member, 'the task');
    const ofTheOwner = await added(seat.owner, 'a chat');

    await served(app)
      .put(suspension())
      .set(TEST_USER_HEADER, seat.owner)
      .expect(204);
    await eventually(async () => !(await read(held)).onHold);

    const released = await read(held);
    const ending = released.notes.find((each) => each.form === 'resumed');

    expect(released.stationId.value).toBe(`${lineId}-build`);
    expect(released.holds.map((each) => [each.end, each.verdict])).toEqual([
      ['continue', 'exploring'],
    ]);
    expect(ending?.voice.isWorld).toBe(true);
    expect(ending?.voice.author).toBeNull();
    expect(ending?.body.value).toMatch(/^The hold ended\. /);
    expect((await read(heldThere)).onHold).toBe(true);
    expect((await read(ofTheOwner)).onHold).toBe(true);
  });

  it('are found by the check when no event tells of the suspension, and do not come back with the member', async () => {
    const releasing = app.get(ReleaseSuspendedHolds);
    const suspendedAt = async (at: Date | null) =>
      db
        .update(schema.workspaceMember)
        .set({ suspendedAt: at })
        .where(
          and(
            eq(schema.workspaceMember.workspaceId, workspaceId),
            eq(schema.workspaceMember.userId, seat.member),
          ),
        );

    await suspendedAt(null);
    const held = await added(seat.member, 'a chat');
    await releasing.everywhere();
    expect((await read(held)).onHold).toBe(true);

    await suspendedAt(NOW);
    await releasing.everywhere();
    const released = await read(held);
    expect(released.onHold).toBe(false);

    await releasing.everywhere();
    await suspendedAt(null);
    await releasing.everywhere();
    const later = await read(held);
    expect(later.onHold).toBe(false);
    expect(later.notes.filter((each) => each.form === 'resumed')).toHaveLength(
      1,
    );
  });

  it('go back to the line when the member leaves the workspace', async () => {
    const held = await added(seat.member, 'a chat');

    await served(app)
      .post(`/api/workspaces/${workspaceId}/leave`)
      .set(TEST_USER_HEADER, seat.member)
      .expect(204);

    await eventually(async () => !(await read(held)).onHold);
  });
});
