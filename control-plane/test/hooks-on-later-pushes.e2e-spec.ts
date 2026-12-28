import { randomUUID } from 'node:crypto';

import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  REPOSITORY_CONTENTS,
  type RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import {
  type GitCall,
  REPOSITORY_GIT,
} from '@github/application/ports/repository-git.port';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import {
  PULL_REQUESTS_BEING_OPENED,
  type PullRequestsBeingOpenedPort,
} from '@work/application/ports/pull-requests-being-opened.port';
import { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { pullRequestBeingOpened } from '@work/infrastructure/persistence/drizzle/schemas/pull-request-being-opened.schema';
import { pushAnswer } from '@work/infrastructure/persistence/drizzle/schemas/push-answer.schema';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-later-push-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'a'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const NAME = `tidepool-${randomUUID().slice(0, 8)}`;
const REPOSITORY = Repository.of(`acme/${NAME}`);
const FROM = 'a'.repeat(40);
const BASE = 'c'.repeat(40);

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let pullRequests = 0;
let commits = 0;
const carried: GitCall[] = [];
// What happens at GitHub while it opens a pull request.
let whileOpening = async (): Promise<void> => {};

const http = () => served(app);

const aCommit = (): string => (++commits).toString(16).padStart(40, '0');

interface TaskRun {
  readonly task: Task;
  readonly runId: string;
  readonly token: string;
  readonly ref: string;
}

const stationOfTasks = () =>
  line.stationKeyed(StationKey.of('code-review')) ??
  expect.unreachable('the Delivery line has a code-review station');

const aTaskRun = async (): Promise<TaskRun> => {
  const station = stationOfTasks();
  const runId = randomUUID();
  const task = Task.add({
    line,
    at: station.id,
    title: TaskTitle.of('Cache the services list'),
    rank: TaskRank.of('i'),
    now: new Date(),
    newId: () => randomUUID(),
  }).assignRun(RunId.of(runId), line);
  await tasks.add(task);
  await db.insert(schema.run).values({
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'claude-code',
    ...requestedByTask(task.id.value, { teamId: team.teamId.value }),
    state: 'queued',
    spec: {
      checkouts: [],
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Cache the services list.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      taskId: task.id.value,
      stationId: station.id.value,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      repositories: [REPOSITORY.value],
    }),
  );
  const assignment = bodyOf<{ token: string; work: { run: { id: string } } }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  );
  expect(assignment.work.run.id).toBe(runId);

  return {
    task,
    runId,
    token: assignment.token,
    ref: `refs/heads/${task.branch.value}`,
  };
};

const opened = ({ task, runId }: TaskRun) =>
  app.get(OpenPullRequest).open(
    {
      runId: RunId.of(runId),
      taskId: task.id,
      stationId: stationOfTasks().id,
    },
    {
      title: PullRequestTitle.of('Cache the services list'),
      body: 'Why.',
      repository: null,
    },
  );

const HOOK = {
  key: 'dba',
  on: 'pull-request.opening',
  // Only a later push has the address of the pull request.
  when: `event.pullRequest.startsWith('https://github.com/acme/')`,
  match: { paths: ['db/**'] },
  // Nothing answers there, so a hook that is asked denies.
  steps: [{ name: 'check', request: { url: 'https://127.0.0.1:1/check' } }],
  failure: 'block',
  signing: {
    secret: `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`,
    secretVersion: 1,
  },
};

const aHook = async (key = HOOK.key): Promise<string> =>
  bodyOf<{ id: string }>(
    await http()
      .post(`/api/v1/resources/teams/${team.teamId.value}/hooks`)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('Idempotency-Key', randomUUID())
      .send({ ...HOOK, key })
      .expect(201),
  ).id;

const pkt = (text: string): string =>
  `${(text.length + 4).toString(16).padStart(4, '0')}${text}`;

const pushing = (run: TaskRun, to: string, lists = true) => {
  const call = http()
    .post(`/api/git/${run.runId}/${NAME}/git-receive-pack`)
    .set('Authorization', `Bearer ${run.token}`)
    .set('Content-Type', 'application/x-git-receive-pack-request')
    // The runner checked that the push drops no commit.
    .set('Spotlight-Fast-Forwards', run.ref);

  return (lists ? call.set('Spotlight-Lists-Push-Files', '1') : call).send(
    `${pkt(`${FROM} ${to} ${run.ref}\0 report-status\n`)}0000PACK`,
  );
};

const asRunner = (run: TaskRun, path: string, body: object) =>
  http()
    .post(`/api/git/${run.runId}/${NAME}/push/${path}`)
    .set('Authorization', `Bearer ${run.token}`)
    .send(body);

const refOf = (run: TaskRun, to: string) => ({
  ref: run.ref,
  from: FROM,
  to,
  keepsCommits: true,
});

const told = (run: TaskRun, to: string, files: readonly string[]) =>
  asRunner(run, 'files', {
    pushes: [{ ...refOf(run, to), files, adds: true, complete: true }],
  }).expect(204);

const answersOf = (run: TaskRun) =>
  db
    .select({ once: pushAnswer.once, denial: pushAnswer.denial })
    .from(pushAnswer)
    .where(eq(pushAnswer.taskId, run.task.id.value));

const heldBranches = () =>
  db
    .select()
    .from(pullRequestBeingOpened)
    .where(eq(pullRequestBeingOpened.workspaceId, team.workspaceId.value));

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(PULL_REQUESTS)
      .useValue(
        partial<PullRequestPort>({
          changedOn: async () => ({ paths: ['src/a.ts'], complete: true }),
          mergeabilityOf: async () => ({
            state: 'open',
            mergeable: true,
            branch: null,
            base: 'main',
            head: null,
          }),
          open: async (opening) => {
            await whileOpening();
            pullRequests += 1;
            return {
              url: `https://github.com/${REPOSITORY.value}/pull/${pullRequests}`,
              number: pullRequests,
              id: 4100 + pullRequests,
              repository: opening.repository.value,
            };
          },
        }),
      )
      .overrideProvider(REPOSITORY_CONTENTS)
      .useValue(
        partial<RepositoryContentsPort>({
          tipOf: async (_workspaceId, _repository, branch) =>
            branch === 'main' ? BASE : null,
        }),
      )
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue({ isConnected: async () => true })
      .overrideProvider(REPOSITORY_GIT)
      .useValue({
        call: async (
          _workspace: unknown,
          _repository: unknown,
          call: GitCall,
        ) => {
          // Spotlight also asks GitHub how its branches stand.
          if (call.method === 'POST') {
            carried.push(call);
          }
          return { status: 200, headers: {}, body: null };
        },
      }),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `later-push-${randomUUID().slice(0, 8)}`);

  const delivery =
    BUILT_IN_LINES.find(
      (each) => each.role?.equals(LineRole.DELIVERY) === true,
    ) ?? expect.unreachable('Spotlight ships a delivery line');
  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: { ...delivery, repositories: [LineRepositoryConfig.of(REPOSITORY)] },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  await app.get(DrizzleLineRepository).add(created);
  await projectStations(
    db,
    created.stations.map((each) => each.id.value),
  );
  line = mapOf(created);

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 20,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'claude-code', models: [] }],
        },
      ],
    })
    .expect(200);
}, 60_000);

beforeEach(async () => {
  whileOpening = async () => {};
  carried.length = 0;
  await db
    .delete(schema.hookDefinition)
    .where(eq(schema.hookDefinition.teamId, team.teamId.value));
});

afterAll(async () => {
  await db
    .delete(schema.hookDefinition)
    .where(eq(schema.hookDefinition.teamId, team.teamId.value));
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a push onto a pull request that is open (e2e)', () => {
  it('goes to GitHub when no hook wants to know about the files, and not when one denies them', async () => {
    await aHook();
    const run = await aTaskRun();
    await opened(run);

    const harmless = aCommit();
    expect(
      bodyOf(
        await asRunner(run, 'wanted', {
          updates: [refOf(run, harmless)],
        }).expect(200),
      ),
    ).toEqual({ lists: [{ ref: run.ref, base: BASE }] });
    await told(run, harmless, ['src/a.ts', 'src/b.ts']);
    await pushing(run, harmless).expect(200);
    expect(carried).toHaveLength(1);
    expect(await answersOf(run)).toEqual([{ once: false, denial: null }]);

    // The answer still counts, so the same push needs no list.
    expect(
      bodyOf(
        await asRunner(run, 'wanted', {
          updates: [refOf(run, harmless)],
        }).expect(200),
      ),
    ).toEqual({ lists: [] });

    const migration = aCommit();
    await told(run, migration, ['db/1.sql', 'src/a.ts']);
    const refused = await pushing(run, migration).buffer(true);

    expect(refused.text).toContain(
      'A hook blocked this push. Nothing was pushed, and the pull request is unchanged.',
    );
    expect(carried).toHaveLength(1);
  });

  it('is asked about without a list from a current runner that sent none, and goes on as before from an older one', async () => {
    await aHook();
    const run = await aTaskRun();
    await opened(run);
    const to = aCommit();

    await pushing(run, to);
    expect(carried).toEqual([]);

    await pushing(run, to, false).expect(200);
    expect(carried).toHaveLength(1);
  });

  it('needs a new answer once a hook of the team changed, was added or was deleted', async () => {
    await aHook();
    const run = await aTaskRun();
    await opened(run);
    const to = aCommit();
    const wants = async () =>
      bodyOf<{ lists: unknown[] }>(
        await asRunner(run, 'wanted', { updates: [refOf(run, to)] }).expect(
          200,
        ),
      ).lists.length === 1;

    await told(run, to, ['src/b.ts']);
    expect(await wants()).toBe(false);

    const added = await aHook('added');
    expect(await wants()).toBe(true);
    await told(run, to, ['src/b.ts']);
    expect(await wants()).toBe(false);

    await http()
      .put(`/api/v1/resources/hooks/${added}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('If-Match', '"1"')
      .send({ ...HOOK, key: 'added', timeoutSeconds: 20 })
      .expect(200);
    expect(await wants()).toBe(true);
    await told(run, to, ['src/b.ts']);
    expect(await wants()).toBe(false);

    await db
      .delete(schema.hookDefinition)
      .where(eq(schema.hookDefinition.id, added));
    expect(await wants()).toBe(true);
  });

  it('is refused while the pull request is being opened, and only then', async () => {
    await aHook();
    const run = await aTaskRun();
    let meanwhile = '';
    whileOpening = async () => {
      expect(await heldBranches()).toHaveLength(1);
      meanwhile = (await pushing(run, aCommit()).buffer(true)).text;
    };

    await opened(run);

    expect(meanwhile).toContain(
      'Nothing was pushed. The pull request is being opened. Push again in a minute.',
    );
    expect(carried).toEqual([]);
    expect(await heldBranches()).toEqual([]);
  });

  it('asks nobody in a team without such a hook', async () => {
    const run = await aTaskRun();
    whileOpening = async () => {
      expect(await heldBranches()).toEqual([]);
    };
    await opened(run);

    await pushing(run, aCommit()).expect(200);

    expect(carried).toHaveLength(1);
    expect(await answersOf(run)).toEqual([]);
  });

  it('leaves no answer behind when the task is deleted', async () => {
    await aHook();
    const run = await aTaskRun();
    await opened(run);
    await told(run, aCommit(), ['src/b.ts']);
    expect(await answersOf(run)).toHaveLength(1);

    await db.delete(schema.task).where(eq(schema.task.id, run.task.id.value));

    expect(await answersOf(run)).toEqual([]);
  });

  it('stays held for the first opening when a second one from the branch ends', async () => {
    await aHook();
    const run = await aTaskRun();
    const openings = app.get<PullRequestsBeingOpenedPort>(
      PULL_REQUESTS_BEING_OPENED,
    );
    const openingAt = (id: string, since: number) =>
      PullRequestBeingOpened.begun({
        id,
        workspaceId: team.workspaceId,
        repository: REPOSITORY,
        branch: run.task.branch,
        since: new Date(since),
      });
    const now = Date.now();
    const first = openingAt(randomUUID(), now - 1_000);
    const second = openingAt(randomUUID(), now);
    // A mark whose end was never written goes with the next opening.
    await openings.begin(openingAt(randomUUID(), now - 10 * 60_000));
    await openings.begin(first);
    await openings.begin(second);
    expect(await heldBranches()).toHaveLength(2);

    await openings.end(second);
    expect((await pushing(run, aCommit()).buffer(true)).text).toContain(
      'Nothing was pushed.',
    );
    expect(carried).toEqual([]);

    await openings.end(first);
    await pushing(run, aCommit()).expect(200);
    expect(carried).toHaveLength(1);
  });

  it.each([
    ['wanted', {}],
    ['wanted', { updates: 'x' }],
    ['wanted', { updates: [{}] }],
    ['wanted', { updates: [null] }],
    ['files', {}],
    ['files', { pushes: [{}] }],
  ])('refuses a malformed list at %s: %j', async (path, body) => {
    await asRunner(await aTaskRun(), path, body).expect(400);
  });

  it.each([[undefined], [[1, null]], ['db/1.sql']])(
    'refuses %j for the files of a push',
    async (files) => {
      const run = await aTaskRun();

      await asRunner(run, 'files', {
        pushes: [
          { ...refOf(run, aCommit()), files, adds: true, complete: true },
        ],
      }).expect(400);
    },
  );

  it('refuses a commit id that is none', async () => {
    const run = await aTaskRun();

    await asRunner(run, 'wanted', { updates: [refOf(run, 'main')] }).expect(
      422,
    );
  });

  it('is told only by the runner that holds the run', async () => {
    const run = await aTaskRun();
    const other = await aTaskRun();

    await asRunner({ ...run, token: other.token }, 'wanted', {
      updates: [refOf(run, aCommit())],
    }).expect(409);
  });
});
