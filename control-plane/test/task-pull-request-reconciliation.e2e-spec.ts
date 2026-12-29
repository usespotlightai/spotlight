import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { insertStations, projectStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date('2026-11-30T23:15:00.000Z');
const LONG_AGO = new Date('2026-11-30T22:30:00.000Z');
const JUST_NOW = new Date('2026-11-30T23:12:00.000Z');

const EVERY = {
  max: 100,
  ofEachWorkspace: 100,
  exceptWorkspaces: [],
  exceptTasks: [],
};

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
  await projectStations(
    database.db,
    line.stations.map((each) => each.id.value),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const withPullRequest = async (
  number: number,
  opened: {
    at: Date;
    closedAt?: Date;
    running?: boolean;
    finished?: boolean;
    completed?: boolean;
  },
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
  const run = RunId.of(randomUUID());
  const note = (body: string) => ({
    line: null,
    body: TaskNoteBody.of(body),
    at: LONG_AGO,
    voice: Voice.station(run),
  });
  const finished =
    opened.finished || opened.completed
      ? added.assignRun(run, line).finishHere(run, line, note('Reviewed.'))
      : added;
  const task = opened.running
    ? added.assignRun(run, line)
    : opened.completed
      ? finished.moveTo(
          line,
          line.completed.id,
          TaskRank.of('i'),
          note('Merged by hand.'),
          { mover: owner },
        )
      : finished;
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
  it('asks GitHub about only the open pull requests, opened a while ago, of tasks that no run works and that are not completed', async () => {
    const waiting = await withPullRequest(66, { at: LONG_AGO });
    await withPullRequest(67, { at: JUST_NOW });
    await withPullRequest(68, { at: LONG_AGO, running: true });
    await withPullRequest(69, { at: LONG_AGO, closedAt: JUST_NOW });
    const finished = await withPullRequest(70, {
      at: LONG_AGO,
      finished: true,
    });
    await withPullRequest(71, { at: LONG_AGO, completed: true });
    const reconcile = vi.fn(async () => true);

    const applied = await new ReconcileTaskPullRequests(
      tasks,
      partial<LineMapsPort>({ findByStation: async () => line }),
      { reconcile, newestFromBranch: vi.fn(async () => null) },
      { inTransaction: async (work) => work() },
      partial<ClockPort>({ now: () => NOW }),
      silent,
      entriesApart(() => NOW).apart,
    ).reconcile();

    expect(applied).toBe(2);
    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(reconcile).toHaveBeenCalledWith(line.workspaceId, waiting);
    expect(reconcile).toHaveBeenCalledWith(line.workspaceId, finished);
  });

  it('finds the tasks that pushed their branch in the window, know no pull request, have no run and are not completed', async () => {
    const SINCE = new Date('2026-11-28T23:15:00.000Z');
    const pushedAt = async (at: Date, task: Task) => {
      await tasks.add(task);
      await database.db.insert(schema.taskPushedHead).values({
        workspaceId: line.workspaceId.value,
        taskId: task.id.value,
        repository: 'acme/api',
        commit: 'c'.repeat(40),
        pushedAt: at,
        holdsOthersCommits: false,
      });

      return task.id.value;
    };
    const implementation = line.stationKeyed(StationKey.of('implementation'));

    if (!implementation) {
      throw new Error('the delivery line has no implementation station');
    }

    const fresh = (title: string) =>
      Task.add({
        line,
        at: implementation.id,
        title: TaskTitle.of(title),
        rank: TaskRank.of('i'),
        createdBy: owner,
        now: LONG_AGO,
        newId: () => randomUUID(),
      });
    const run = RunId.of(randomUUID());

    const pushed = await pushedAt(LONG_AGO, fresh('Pushed a while ago'));
    // Three hours before the tick: asked in the first ten minutes of the hour.
    const hourly = await pushedAt(
      new Date('2026-11-30T20:00:00.000Z'),
      fresh('Pushed hours ago'),
    );
    await pushedAt(
      new Date('2026-11-30T20:30:00.000Z'),
      fresh('Pushed hours ago, not due'),
    );
    await pushedAt(JUST_NOW, fresh('Pushed just now'));
    await pushedAt(
      new Date(SINCE.getTime() - 1),
      fresh('Pushed before the window'),
    );
    await pushedAt(LONG_AGO, fresh('Still running').assignRun(run, line));
    await pushedAt(
      LONG_AGO,
      fresh('Completed').moveTo(
        line,
        line.completed.id,
        TaskRank.of('i'),
        {
          line: null,
          body: TaskNoteBody.of('Done by hand.'),
          at: LONG_AGO,
          voice: Voice.station(run),
        },
        { mover: owner },
      ),
    );
    const withPr = fresh('Knows its pull request');
    await pushedAt(LONG_AGO, withPr);
    await database.db.insert(schema.taskPullRequest).values({
      workspaceId: line.workspaceId.value,
      taskId: withPr.id.value,
      url: 'https://github.com/acme/api/pull/99',
      openedAt: LONG_AGO,
      closedAt: LONG_AGO,
    });

    const found = await tasks.pushedWithoutPullRequestBetween(
      SINCE,
      new Date('2026-11-30T23:05:00.000Z'),
      EVERY,
    );

    expect(found.map((each) => each.id.value).sort()).toEqual(
      [pushed, hourly].sort(),
    );
  });

  it('shares its places among the workspaces, one of each before a second of any, and leaves out those it is told', async () => {
    const opened = async (seat: Awaited<ReturnType<typeof createTeam>>) => {
      const url = `https://github.com/acme/api/pull/${randomUUID()}`;

      await database.db.insert(schema.taskPullRequest).values({
        workspaceId: seat.workspaceId.value,
        taskId: seat.list.id.value,
        url,
        openedAt: LONG_AGO,
      });
      return seat.list.id.value;
    };
    const one = await createTeam(
      database.db,
      tasks,
      `share-${randomUUID().slice(0, 8)}`,
    );
    const only = await opened(one);

    for (const number of [101, 102, 103, 104, 105, 106]) {
      await withPullRequest(number, { at: LONG_AGO });
    }

    const share = async (over: Partial<typeof EVERY> | object) =>
      (
        await tasks.waitingOnPullRequestsOpenedBefore(
          new Date('2026-11-30T23:05:00.000Z'),
          { ...EVERY, ...over },
        )
      ).map((each) => each.id.value);

    expect(await share({ max: 2 })).toContain(only);
    expect(await share({ ofEachWorkspace: 2 })).toHaveLength(3);
    expect(await share({ exceptWorkspaces: [line.workspaceId] })).toEqual([
      only,
    ]);
    expect(await share({ exceptTasks: [TaskId.of(only)] })).not.toContain(only);
    // More than the 65,535 parameters one query may have.
    const others = Array.from({ length: 70_000 }, (_, at) =>
      TaskId.of(`task_${at}`),
    );
    expect(
      await share({ exceptTasks: [...others, TaskId.of(only)] }),
    ).toHaveLength(8);
  });
});
