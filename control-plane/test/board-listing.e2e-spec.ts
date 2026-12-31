import { randomUUID } from 'node:crypto';

import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { DrizzlePersonReader } from '@identity/infrastructure/persistence/drizzle/readers/person.reader';
import { DrizzleWorkspaceRoles } from '@identity/infrastructure/persistence/drizzle/readers/workspace-roles.reader';
import { DrizzleTeamRepository } from '@identity/infrastructure/persistence/drizzle/repositories/team.repository';
import { DrizzleWorkspaceRepository } from '@identity/infrastructure/persistence/drizzle/repositories/workspace.repository';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskReader } from '@work/infrastructure/persistence/drizzle/readers/task.reader';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { createTeam } from './support/team';

const _access = (db: DrizzleDatabase) =>
  new WorkspaceAccess(
    new DrizzleWorkspaceRoles(db),
    new DrizzleWorkspaceRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    }),
    new DrizzleTeamRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    }),
  );

const NOW = new Date('2026-01-02T03:04:05.000Z');

let database: TestDatabase;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let board: DrizzleTaskReader;

beforeAll(async () => {
  database = await openDatabase('board_listing');
  db = database.db;
  tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
  board = new DrizzleTaskReader(
    db,
    new DrizzlePersonReader(new DrizzleContext(db)),
    {
      progressOf: async () => [],
    },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the tasks the board reads for a team', () => {
  it('leaves the setup list out but keeps ordinary work', async () => {
    const { owner, teamId, stationId, line } = await createTeam(
      db,
      tasks,
      `board-${randomUUID()}`,
    );

    const work = Task.add({
      line,
      at: stationId,
      title: TaskTitle.of('Ship the thing'),
      rank: TaskRank.between(null, null),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    });

    await tasks.add(work);

    const listed = await board.listForTeam(teamId, {
      state: 'board',
      search: null,
    });

    expect(listed.items.map((each) => each.title)).toEqual(['Ship the thing']);
  });
});

describe('what a task blocks', () => {
  it('lists the open tasks that wait for it, and what each waits for', async () => {
    const { owner, teamId, stationId, line } = await createTeam(
      db,
      tasks,
      `blocks-${randomUUID()}`,
    );
    const add = async (title: string, blockedBy: readonly TaskId[] = []) => {
      const added = Task.add({
        line,
        at: stationId,
        title: TaskTitle.of(title),
        rank: TaskRank.between(null, null),
        createdBy: owner,
        blockedBy,
        now: NOW,
        newId: () => randomUUID(),
      });

      await tasks.add(added);

      return added;
    };

    const api = await add('Add the API');
    const docs = await add('Write the docs');
    const web = await add('Show it on the web', [api.id, docs.id]);
    const polish = await add('Polish it', [api.id]);

    await tasks.save(polish.blockerCompleted(api.id, line, [], NOW));

    const listed = await board.listForTeam(teamId, {
      state: 'board',
      search: null,
    });
    const named = (title: string) =>
      listed.items.find((each) => each.title === title);
    const linked = (task: Task) => ({
      id: task.id.value,
      title: task.title.value,
      teamId: teamId.value,
      stations: line.stations.length,
    });
    const linksOf = (title: string, kind: 'blockedBy' | 'blocks' | 'related') =>
      (named(title)?.[kind] ?? []).map(({ station, ...rest }) => ({
        ...rest,
        stations: station.count,
      }));

    expect(linksOf('Add the API', 'blocks')).toEqual([linked(web)]);
    expect(linksOf('Write the docs', 'blocks')).toEqual([linked(web)]);
    expect(linksOf('Show it on the web', 'blocks')).toEqual([]);
    expect(
      linksOf('Show it on the web', 'blockedBy').map((each) => each.title),
    ).toEqual(['Add the API', 'Write the docs']);
    expect(linksOf('Add the API', 'related')).toEqual([linked(polish)]);
    expect(linksOf('Polish it', 'related')).toEqual([linked(api)]);
    expect(named('Polish it')?.blockedBy).toEqual([]);
  });
});

describe('the pull requests of a task', () => {
  it('keeps one in each repository, the first opened first', async () => {
    const { owner, teamId, stationId, line } = await createTeam(
      db,
      tasks,
      `pulls-${randomUUID()}`,
    );
    const api = PullRequestUrl.of('https://github.com/acme/api/pull/7');
    const docs = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
    const work = Task.add({
      line,
      at: stationId,
      title: TaskTitle.of('Ship the thing'),
      rank: TaskRank.between(null, null),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    });

    await tasks.add(
      Task.rehydrate({
        isLedFromOutside: false,
        id: work.id,
        workspaceId: work.workspaceId,
        stationId: work.stationId,
        title: work.title,
        branch: work.branch,
        description: null,
        rank: work.rank,
        currentRunId: null,
        session: null,
        claimedBy: null,
        notes: [],
        createdAt: NOW,
        originStationId: null,
        createdBy: owner,
        openedFrom: work.openedFrom,
        ownedPullRequests: [
          OwnedPullRequest.of(api, NOW),
          OwnedPullRequest.of(docs, NOW),
        ],
        finishedAt: null,
        revision: work.revision,
        version: 0,
      }),
    );

    const stored = await tasks.find(work.id);
    const listed = await board.findInTeam(teamId, work.id);

    expect(stored?.pullRequests.map((each) => each.value)).toEqual([
      api.value,
      docs.value,
    ]);
    expect(listed?.pullRequests).toEqual([api.value, docs.value]);
  });

  it('stores when a pull request reopened, so a close heard of after it changes nothing', async () => {
    const { owner, stationId, line } = await createTeam(
      db,
      tasks,
      `reopened-${randomUUID()}`,
    );
    const api = PullRequestUrl.of('https://github.com/acme/api/pull/7');
    const reopenedAt = new Date(NOW.getTime() + 60_000);
    const work = Task.add({
      line,
      at: stationId,
      title: TaskTitle.of('Retry uploads'),
      rank: TaskRank.between(null, null),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    });

    await tasks.add(
      Task.rehydrate({
        ...work,
        ownedPullRequests: [OwnedPullRequest.of(api, NOW)],
      }),
    );
    const added = present(await tasks.find(work.id));
    await tasks.save(added.pullRequestReopened(api, reopenedAt));

    const stored = present(await tasks.find(work.id));

    expect(stored.ownedPullRequests[0]?.stateAt).toEqual(reopenedAt);
    expect(
      stored.pullRequestClosed(api, NOW, { line: null, ranksAtHeldMove: [] })
        .openPullRequests,
    ).toEqual([api]);
  });
});

describe('the close of a pull request that the task acted on', () => {
  it('stores of which kind it was and when, so a later merge still counts', async () => {
    const { owner, stationId, line } = await createTeam(
      db,
      tasks,
      `routed-${randomUUID()}`,
    );
    const api = PullRequestUrl.of('https://github.com/acme/api/pull/7');
    const closed = { url: api, merged: false, at: NOW };
    const work = Task.add({
      line,
      at: stationId,
      title: TaskTitle.of('Retry uploads'),
      rank: TaskRank.between(null, null),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    });

    await tasks.add(
      Task.rehydrate({
        ...work,
        ownedPullRequests: [OwnedPullRequest.of(api, NOW)],
      }),
    );
    const added = present(await tasks.find(work.id));
    await tasks.save(
      Task.rehydrate({
        ...added,
        ownedPullRequests: added.ownedPullRequests.map((each) =>
          each.routedClose(closed),
        ),
      }),
    );

    const stored = present(await tasks.find(work.id));

    expect(stored.ownedPullRequests[0]?.routedAt).toEqual(NOW);
    expect(stored.hasRouted(closed)).toBe(true);
    expect(stored.hasRouted({ url: api, merged: true, at: null })).toBe(false);
  });
});

describe('where a task came from', () => {
  it('names the integration that opened it, and nothing for a person', async () => {
    const { owner, teamId, stationId, line } = await createTeam(
      db,
      tasks,
      `source-${randomUUID()}`,
    );
    const opened = (title: string, receivedFrom: Happening | null) =>
      Task.add({
        line,
        at: stationId,
        title: TaskTitle.of(title),
        rank: TaskRank.between(null, null),
        createdBy: receivedFrom ? null : owner,
        receivedFrom,
        now: NOW,
        newId: () => randomUUID(),
      });
    const fromLinear = opened(
      'Fix the login',
      Happening.of('linear.issue.created'),
    );
    const byHand = opened('Write the spec', null);

    await tasks.add(fromLinear);
    await tasks.add(byHand);

    expect((await board.findInTeam(teamId, fromLinear.id))?.source).toBe(
      'linear',
    );
    expect((await board.findInTeam(teamId, byHand.id))?.source).toBeNull();
  });
});

describe('the configuration a task’s run started on', () => {
  it('reads the image, prompt and repository setups of its newest run at its station', async () => {
    const { owner, workspaceId, teamId, stationId, line } = await createTeam(
      db,
      tasks,
      `ran-on-${randomUUID()}`,
    );
    const added = Task.add({
      line,
      at: stationId,
      title: TaskTitle.of('Add a Python ingest service'),
      rank: TaskRank.between(null, null),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    });
    const working = Task.rehydrate({
      ...added,
      currentRunId: RunId.of(randomUUID()),
    });
    const idle = Task.add({
      line,
      at: stationId,
      title: TaskTitle.of('Not worked yet'),
      rank: TaskRank.between(null, null),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    });

    await tasks.add(working);
    await tasks.add(idle);

    const ordered = (at: Date, image: string, prompt: string) => ({
      id: randomUUID(),
      workspaceId: workspaceId.value,
      kind: 'task' as const,
      taskId: working.id.value,
      taskRevision: working.revision.value,
      stationId: stationId.value,
      stationConfig: {
        prompt,
        harness: 'claude-code',
        model: null,
        effort: null,
        profile: null,
        image,
        repositories: [{ name: 'api', setup: 'pip install -e .' }],
        skills: [],
        tools: [],
        decisions: false,
        memories: false,
        memoryFiles: [],
      },
      stationFingerprint: randomUUID(),
      orderedAt: at,
    });

    await db
      .insert(dispatch)
      .values([
        ordered(NOW, 'node:22', 'Write the service.'),
        ordered(
          new Date(NOW.getTime() + 60_000),
          'python:3.13',
          'Write the Python service.',
        ),
      ]);

    const listed = await board.listForTeam(teamId, {
      state: 'board',
      search: null,
    });
    const named = (title: string) =>
      listed.items.find((each) => each.title === title);

    expect(named('Add a Python ingest service')?.ranOn).toEqual({
      image: 'python:3.13',
      prompt: 'Write the Python service.',
      repositories: [{ name: 'api', setup: 'pip install -e .' }],
    });
    expect(named('Not worked yet')?.ranOn).toBeNull();
  });
});
