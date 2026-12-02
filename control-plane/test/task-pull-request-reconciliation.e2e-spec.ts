import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date('2026-11-30T23:15:00.000Z');
const LONG_AGO = new Date('2026-11-30T22:30:00.000Z');
const JUST_NOW = new Date('2026-11-30T23:12:00.000Z');

let database: TestDatabase;
let tasks: DrizzleTaskRepository;
let line: LineMap;
let owner: UserId;

const silent = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

beforeAll(async () => {
  database = await openDatabase('task_pull_request_reconciliation');
  const context = new DrizzleContext(database.db);
  tasks = new DrizzleTaskRepository(context, { dispatch: async () => {} });

  const team = await createTeam(
    database.db,
    tasks,
    `reconcile-${randomUUID().slice(0, 8)}`,
  );
  owner = team.owner;
  line = deliveryLineOf({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    harness: HarnessId.of('dev'),
    newId: () => randomUUID(),
  });

  await database.db.insert(schema.line).values({
    id: line.id.value,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: line.key.value,
    name: line.name.value,
  });
  await insertStations(
    database.db,
    line.stations.map((each) => ({
      id: each.id.value,
      workspaceId: team.workspaceId.value,
      lineId: line.id.value,
      key: each.key.value,
      name: each.name.value,
      position: each.position,
      kind: each.kind,
    })),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const withPullRequest = async (
  number: number,
  opened: { at: Date; closedAt?: Date; running?: boolean },
): Promise<PullRequestUrl> => {
  const station = line.stationKeyed(StationKey.of('code-review'));

  if (!station) {
    throw new Error('the delivery line has no code-review station');
  }

  const added = Task.add({
    line,
    at: station.id,
    title: TaskTitle.of(`Task ${number}`),
    rank: TaskRank.of('i'),
    createdBy: owner,
    now: LONG_AGO,
    newId: () => randomUUID(),
  });
  const task = opened.running
    ? added.assignRun(RunId.of(randomUUID()), line)
    : added;
  const url = PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`);

  await tasks.add(task);
  await database.db.insert(schema.taskPullRequest).values({
    workspaceId: line.workspaceId.value,
    taskId: task.id.value,
    url: url.value,
    openedAt: opened.at,
    closedAt: opened.closedAt ?? null,
  });

  return url;
};

describe('reconciling the pull requests that tasks wait on (e2e)', () => {
  it('asks GitHub about only the open pull requests, opened a while ago, of tasks that no run works', async () => {
    const waiting = await withPullRequest(66, { at: LONG_AGO });
    await withPullRequest(67, { at: JUST_NOW });
    await withPullRequest(68, { at: LONG_AGO, running: true });
    await withPullRequest(69, { at: LONG_AGO, closedAt: JUST_NOW });
    const reconcile = vi.fn(async () => true);

    const applied = await new ReconcileTaskPullRequests(
      tasks,
      { reconcile },
      partial<ClockPort>({ now: () => NOW }),
      silent,
    ).reconcile();

    expect(applied).toBe(1);
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(
      line.workspaceId,
      waiting,
    );
  });
});
