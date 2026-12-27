import { randomUUID } from 'node:crypto';

import {
  CHANGE_STACK_GENERATOR,
  type ChangeStackGeneratorPort,
} from '@change-review/application/ports/change-stack-generator.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const HOST = `host-hand-over-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'h'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

// Drafts only the changes that hold this line, in one layer. The others stay in the state they were handed over in.
const DRAFTED = 'drafted()';

const GENERATOR: ChangeStackGeneratorPort = {
  generate: async ({ diff }) =>
    diff.hunks.some((hunk) => hunk.patch.includes(DRAFTED))
      ? {
          status: 'drafted',
          usage: null,
          cohorts: [
            {
              kind: 'change',
              title: 'Queue',
              intent: 'Retry uploads',
              joinedBecause: 'One change',
              layers: [
                {
                  title: 'Retry uploads',
                  summary: 'The queue tries again',
                  dependsOn: [],
                  hunks: diff.hunks.map(({ id }) => ({ hunk: id })),
                  notes: diff.files.map(({ path }) => ({
                    path,
                    note: 'Tries again',
                  })),
                  questions: [],
                },
              ],
            },
          ],
        }
      : SESSION_WAITING,
};

const http = () => served(app);

const checkoutOf = (path: string, taskId: string) => ({
  remote: 'spotlight:repository',
  path,
  branch: `feat/test-${taskId}`,
});

interface LeasedRun {
  readonly taskId: string;
  readonly runId: string;
  readonly token: string;
}

const claimed = async (): Promise<LeasedRun> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: team.stationId.value,
    title: 'Retry uploads',
    originStationId: team.stationId.value,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
  });
  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    harness: 'claude-code',
    state: 'queued',
    spec: {
      checkouts: [checkoutOf('api', taskId), checkoutOf('web', taskId)],
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Retry uploads.',
      handover: { options: ['ship'], noteLimit: 0 },
      resume: {},
      diffs: true,
      check: 'npm test',
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      taskId,
      stationId: team.stationId.value,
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

  return { taskId, runId, token: assignment.token };
};

const changing = (line: string, path = 'queue.js'): string =>
  [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    '@@ -1 +1 @@',
    '-stall()',
    `+${line}`,
    '',
  ].join('\n');

const handOver = (
  { token, runId }: LeasedRun,
  over: {
    diff?: string | null;
    redacted?: string[];
    repository?: string;
    attempt?: number;
  } = {},
) =>
  http()
    .post(`/api/runs/${runId}/change-stacks`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      diff: changing('retry()'),
      repository: 'api',
      base: COMMIT,
      attempt: 1,
      ...over,
    });

const stacksOf = (runId: string) =>
  db
    .select()
    .from(schema.changeStack)
    .where(eq(schema.changeStack.runId, runId));

interface ShownStack {
  readonly id: string;
  readonly state: string;
  readonly failure: string | null;
  readonly repository: string;
  readonly check: { status: string; reason: string | null } | null;
  readonly files: { readonly hunks: { readonly patch: string }[] }[];
}

const shownAt = async (place: string): Promise<ShownStack[]> =>
  bodyOf<{ stacks: ShownStack[] }>(
    await http()
      .get(`/api/teams/${team.teamId.value}/${place}/change-stacks`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  ).stacks;

const againFrom = (runId: string) =>
  db.update(schema.run).set({ attempt: 2 }).where(eq(schema.run.id, runId));

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(CHANGE_STACK_GENERATOR).useValue(GENERATOR),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `hand-over-${randomUUID().slice(0, 8)}`,
  );
  await db.insert(schema.lineRepository).values(
    ['acme/api', 'acme/web'].map((repository) => ({
      lineId: team.line.id.value,
      repository,
    })),
  );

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
      name: 'hand-over-box',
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

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('handing over what a run changed', () => {
  it('makes one stack of a hand-over the runner sends again', async () => {
    const run = await claimed();

    await handOver(run).expect(204);
    await handOver(run).expect(204);

    expect(await stacksOf(run.runId)).toHaveLength(1);
  });

  it('makes one stack of a hand-over that arrives several times at once', async () => {
    const run = await claimed();

    const answers = await Promise.all(
      Array.from({ length: 5 }, async () => (await handOver(run)).status),
    );

    expect(answers).toEqual([204, 204, 204, 204, 204]);
    expect(await stacksOf(run.runId)).toHaveLength(1);
  });

  it('makes a stack for each repository the run changed', async () => {
    const run = await claimed();

    await handOver(run, { repository: 'api' }).expect(204);
    await handOver(run, { repository: 'web' }).expect(204);

    const stacks = await stacksOf(run.runId);

    expect(stacks).toHaveLength(2);
    expect(new Set(stacks.map((each) => each.repository))).toEqual(
      new Set(['api', 'web']),
    );
  });

  it('makes a stack for each attempt, and shows the last one at the run and the task', async () => {
    const run = await claimed();

    await handOver(run).expect(204);
    await againFrom(run.runId);
    await handOver(run, { attempt: 2, diff: changing('retry(2)') }).expect(204);

    expect(await stacksOf(run.runId)).toHaveLength(2);

    for (const place of [`runs/${run.runId}`, `tasks/${run.taskId}`]) {
      const [shown, ...older] = await shownAt(place);

      expect(older).toEqual([]);
      expect(shown.files[0]?.hunks[0]?.patch).toContain('retry(2)');
    }
  });

  it('still shows a person the stack they read after a later attempt made a newer one', async () => {
    const run = await claimed();

    await handOver(run).expect(204);
    const [read] = await shownAt(`runs/${run.runId}`);
    await againFrom(run.runId);
    await handOver(run, { attempt: 2, diff: changing('retry(2)') }).expect(204);

    const at = `/api/teams/${team.teamId.value}/change-stacks`;
    const found = bodyOf<ShownStack>(
      await http()
        .get(`${at}/${read.id}`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

    expect(found.id).toBe(read.id);
    expect(found.files).toEqual(read.files);

    await http()
      .get(`${at}/${read.id}`)
      .set(TEST_USER_HEADER, randomUUID())
      .expect(404);
    await http()
      .get(`${at}/unknown`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(404);
  });

  it('refuses a hand-over of an attempt the run never made', async () => {
    const run = await claimed();

    await handOver(run, { attempt: 2 }).expect(404);
    await handOver(run, { attempt: 0 }).expect(404);

    expect(await stacksOf(run.runId)).toEqual([]);
  });

  it.each([
    [
      'more than 2,000 hunks',
      Array.from({ length: 2_001 }, (_, at) =>
        changing('retry()', `queue-${at}.js`),
      ).join(''),
    ],
    ['more than 6 MiB', changing('x'.repeat(6 * 1024 * 1024))],
    ['more than the runner can hand over', null],
  ])(
    'says why at the run and the task when the change has %s',
    async (_, diff) => {
      const run = await claimed();

      await handOver(run, { diff }).expect(204);
      await handOver(run, { diff }).expect(204);

      expect(await stacksOf(run.runId)).toHaveLength(1);

      for (const place of [`runs/${run.runId}`, `tasks/${run.taskId}`]) {
        const [shown] = await shownAt(place);

        expect(shown).toMatchObject({
          state: 'failed',
          failure:
            'The change is too large for one change stack. Limit: 2,000 hunks and 6 MiB.',
          files: [],
        });
      }
    },
  );

  it('stacks a change of 2,000 hunks', async () => {
    const run = await claimed();

    await handOver(run, {
      diff: Array.from({ length: 2_000 }, (_, at) =>
        changing('retry()', `queue-${at}.js`),
      ).join(''),
    }).expect(204);

    const [stack] = await stacksOf(run.runId);

    expect(stack.state).toBe('generating');
  });

  const REDACTED = [
    'diff --git a/config.env b/config.env',
    'index 1111111..2222222 100644',
    '--- a/config.env',
    '+++ b/config.env',
    '@@ -1,2 +1,2 @@',
    ' KEY=spotlight-egress:KEY',
    '-RETRIES=stall()',
    `+RETRIES=${DRAFTED}`,
    '',
  ].join('\n');

  const checkOf = async (run: LeasedRun, redacted?: string[]) => {
    await handOver(run, { diff: REDACTED, redacted }).expect(204);

    return vi.waitFor(
      async () => {
        await app.get(WorkChangeStacks).processDue();
        await app.get(WorkChangeStacks).idle();
        const [shown] = await shownAt(`runs/${run.runId}`);

        expect(shown.check).toBeTruthy();
        return shown.check;
      },
      { timeout: 15_000, interval: 200 },
    );
  };

  it('skips the check of a change whose secret value was removed, and says why', async () => {
    expect(
      await checkOf(await claimed(), ['spotlight-egress:KEY']),
    ).toMatchObject({
      status: 'skipped',
      reason:
        'The change contains a secret value, which Spotlight removed. The layers can’t be checked without it.',
    });
  }, 30_000);

  it('checks a change that names a stand-in itself, where no secret value was removed', async () => {
    expect(await checkOf(await claimed())).toMatchObject({
      status: 'waiting',
      reason: null,
    });
  }, 30_000);
});
