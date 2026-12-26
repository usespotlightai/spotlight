import { randomUUID } from 'node:crypto';

import { Line } from '@lines/domain/aggregates/line.aggregate';
import { Station } from '@lines/domain/entities/station.entity';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { listed } from '@work/application/rendering/setup-steps';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { welcomeTask } from '@work/domain/services/welcome-task';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import type { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, inArray } from 'drizzle-orm';

import * as schema from './schema';
import { insertStations, mapOf } from './stations';

const NOW = new Date('2026-01-02T03:04:05.000Z');

export interface ListSetUp {
  readonly stationId: StationId;
  readonly line: LineMap;
  readonly list: Task;
}

export interface CreatedTeam extends ListSetUp {
  readonly slug: string;
  readonly owner: UserId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

export interface SeatedTeam {
  readonly owner: string;
  readonly member: string;
  readonly unseat: () => Promise<void>;
}

export const listSetUp = async (
  db: DrizzleDatabase,
  tasks: DrizzleTaskRepository,
  of: { workspaceId: string; teamId: string; owner: string },
): Promise<ListSetUp> => {
  const { workspaceId, teamId, owner } = of;
  const stationId = randomUUID();
  const lineId = randomUUID();
  await db.insert(schema.line).values({
    id: lineId,
    workspaceId,
    teamId,
    key: 'default',
    name: 'Default',
    // Lines made by the fixtures ask before filing, as every line did before DOP-1.
    maintenanceFileDefault: 'ask',
  });

  const completedId = randomUUID();
  await insertStations(db, [
    {
      id: stationId,
      workspaceId: workspaceId,
      lineId: lineId,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: completedId,
      workspaceId: workspaceId,
      lineId: lineId,
      key: 'completed',
      name: 'Completed',
      position: 1,
      kind: 'completed',
    },
  ]);

  const line = mapOf(
    Line.rehydrate({
      id: LineId.of(lineId),
      workspaceId: WorkspaceId.of(workspaceId),
      teamId: TeamId.of(teamId),
      key: LineKey.of('default'),
      name: LineName.of('Default'),
      version: 0,
      stations: [
        Station.of({
          id: StationId.of(stationId),
          key: StationKey.of('backlog'),
          name: StationName.of('Backlog'),
          position: 0,
          color: StationColor.plain(),
          kind: 'backlog',
        }),
        Station.of({
          id: StationId.of(completedId),
          key: StationKey.of('completed'),
          name: StationName.of('Completed'),
          position: 1,
          color: StationColor.plain(),
          kind: 'completed',
        }),
      ],
    }),
  );

  const list = welcomeTask({
    line,
    noteBody: TaskNoteBody.of(
      listed({ platform: false, selfService: false }, { needsModelKey: false }),
    ),
    owner: UserId.of(owner),
    now: NOW,
    newId: () => randomUUID(),
  });

  await tasks.add(list);

  return { stationId: StationId.of(stationId), line, list };
};

export const addedTask = async (
  tasks: DrizzleTaskRepository,
  team: CreatedTeam,
): Promise<Task> => {
  const task = welcomeTask({
    line: team.line,
    noteBody: TaskNoteBody.of(
      listed({ platform: false, selfService: false }, { needsModelKey: false }),
    ),
    owner: team.owner,
    now: NOW,
    newId: () => randomUUID(),
  });

  await tasks.add(task);

  return task;
};

export const createTeam = async (
  db: DrizzleDatabase,
  tasks: DrizzleTaskRepository,
  slug: string,
): Promise<CreatedTeam> => {
  const workspaceId = randomUUID();
  const teamId = randomUUID();
  const owner = randomUUID();

  await db.insert(schema.user).values({
    id: owner,
    name: 'Ada',
    email: `${owner}@example.com`,
  });

  await db
    .insert(schema.workspace)
    .values({ id: workspaceId, name: slug, slug });

  await db
    .insert(schema.workspaceMember)
    .values({ workspaceId, userId: owner, role: 'owner' });

  await db.insert(schema.team).values({
    id: teamId,
    workspaceId,
    key: slug,
    name: slug,
    origin: 'configuration',
  });

  await db
    .insert(schema.teamMember)
    .values({ workspaceId, teamId, userId: owner });

  const { stationId, line, list } = await listSetUp(db, tasks, {
    workspaceId,
    teamId,
    owner,
  });

  return {
    slug,
    owner: UserId.of(owner),
    workspaceId: WorkspaceId.of(workspaceId),
    teamId: TeamId.of(teamId),
    stationId,
    line,
    list,
  };
};

export const seatTeam = async (
  db: DrizzleDatabase,
  id: string,
): Promise<SeatedTeam> => {
  const owner = randomUUID();
  const member = randomUUID();

  await db.insert(schema.user).values([
    { id: owner, name: 'Ada', email: `${owner}@example.com` },
    { id: member, name: 'Bea', email: `${member}@example.com` },
  ]);
  await db.insert(schema.workspace).values({ id, name: id, slug: id });
  await db.insert(schema.workspaceMember).values([
    { workspaceId: id, userId: owner, role: 'owner' },
    { workspaceId: id, userId: member, role: 'member' },
  ]);
  await db.insert(schema.team).values({
    id,
    workspaceId: id,
    key: 'team',
    name: id,
    origin: 'configuration',
  });
  await db.insert(schema.teamMember).values([
    { workspaceId: id, teamId: id, userId: owner },
    { workspaceId: id, teamId: id, userId: member },
  ]);

  return {
    owner,
    member,
    unseat: async (): Promise<void> => {
      await db.delete(schema.task).where(eq(schema.task.workspaceId, id));
      await db.delete(schema.line).where(eq(schema.line.teamId, id));
      await db
        .delete(schema.skillDefinition)
        .where(eq(schema.skillDefinition.teamId, id));
      await db
        .delete(schema.harnessProfile)
        .where(eq(schema.harnessProfile.teamId, id));
      await db.delete(schema.team).where(eq(schema.team.workspaceId, id));
      await db
        .delete(schema.workspaceInvite)
        .where(eq(schema.workspaceInvite.workspaceId, id));
      await db.delete(schema.workspace).where(eq(schema.workspace.id, id));
      await db
        .delete(schema.userEmail)
        .where(inArray(schema.userEmail.userId, [owner, member]));
      await db
        .delete(schema.user)
        .where(inArray(schema.user.id, [owner, member]));
    },
  };
};
