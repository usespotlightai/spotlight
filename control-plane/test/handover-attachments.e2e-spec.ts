import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { asc, eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-handover-files-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'h'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BACKLOG = randomUUID();
const BUILD = randomUUID();
const SHIP = randomUUID();
const DEPLOY = randomUUID();

const granted = new Map<string, { uploader: string; file: Attachment }>();
const taken: string[] = [];

const attachmentStore = partial<AttachmentStorePort>({
  grant: async (
    _workspace: unknown,
    uploader: UserId | RunId,
    file: Attachment,
  ) => {
    granted.set(file.id.value, { uploader: uploader.value, file });
    return {
      url: `https://files.test/pending/${file.id.value}`,
      headers: { 'content-type': file.contentType },
    };
  },
  received: async (
    _workspace: unknown,
    ids: readonly AttachmentId[],
    uploadedBy?: RunId,
  ) =>
    ids.map((id) => {
      const upload = granted.get(id.value);

      if (!upload) {
        throw new InvalidAttachmentError('was never uploaded');
      }
      if (uploadedBy && upload.uploader !== uploadedBy.value) {
        throw new InvalidAttachmentError('was not uploaded by this run');
      }

      return upload.file;
    }),
  taken: async (_workspace: unknown, files: readonly Attachment[]) =>
    void taken.push(...files.map((each) => each.id.value)),
});

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const http = () => served(app);

const runner = (token: string) => ({
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {}),
});

const heartbeat = async () => {
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 4,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [
            { id: 'dev', models: [] },
            { id: 'claude-code', models: [] },
          ],
        },
      ],
    })
    .expect(200);
};

const lostEarlierSandboxes = async () => {
  await db
    .update(schema.sandbox)
    .set({ state: 'gone', goneAt: new Date() })
    .where(ne(schema.sandbox.state, 'gone'));
};

const claimed = async (runId: string): Promise<string> => {
  await lostEarlierSandboxes();
  await heartbeat();

  const assignment = bodyOf<{ token: string; work: { run: { id: string } } }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  );

  expect(assignment.work.run.id).toBe(runId);

  return assignment.token;
};

const aTaskWithLeasedRun = async (
  at = BUILD,
): Promise<{ taskId: string; runId: string }> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: at,
    title: 'Drain the queue',
    originStationId: at,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    currentRunId: runId,
  });
  await db.insert(schema.run).values({
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['review', 'ship', 'done'], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId,
      stationId: at,
    }),
  );

  return { taskId, runId };
};

const upload = async (token: string, runId: string, name: string) =>
  bodyOf<{ id: string; url: string; headers: Record<string, string> }>(
    await runner(token)
      .post(`/api/runs/${runId}/attachments`, {
        name,
        contentType: 'image/png',
        size: 3,
      })
      .expect(201),
  );

const filesOnNotes = (taskId: string) =>
  db
    .select({
      notePosition: schema.taskAttachment.notePosition,
      name: schema.taskAttachment.name,
    })
    .from(schema.taskAttachment)
    .where(eq(schema.taskAttachment.taskId, taskId))
    .orderBy(asc(schema.taskAttachment.place));

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(ATTACHMENT_STORE).useValue(attachmentStore),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `handover-files-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: BACKLOG,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: BUILD,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'build',
      name: 'Build',
      position: 1,
      kind: 'work',
      harness: 'dev',
    },
    {
      id: SHIP,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'ship',
      name: 'Ship',
      position: 2,
      kind: 'work',
      harness: 'dev',
    },
    {
      id: DEPLOY,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'deploy',
      name: 'Deploy',
      position: 3,
      kind: 'work',
      harness: 'claude-code',
      finishes: true,
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 4,
      kind: 'completed',
    },
  ]);
  await db.insert(schema.stationRoute).values({
    stationId: BUILD,
    toStationId: SHIP,
  });

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('files a run attaches to its handover', () => {
  it('grants the runner holding the run an upload, by the run', async () => {
    const { runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    const grant = await upload(token, runId, 'light.png');

    expect(grant.url).toBe(`https://files.test/pending/${grant.id}`);
    expect(grant.headers).toEqual({ 'content-type': 'image/png' });
    expect(granted.get(grant.id)?.uploader).toBe(runId);
  });

  it('grants no upload for a run the runner does not hold', async () => {
    const { runId } = await aTaskWithLeasedRun();
    await claimed(runId);
    const other = await aTaskWithLeasedRun();
    const otherToken = await claimed(other.runId);

    await runner(otherToken)
      .post(`/api/runs/${runId}/attachments`, {
        name: 'light.png',
        contentType: 'image/png',
        size: 3,
      })
      .expect(404);
  });

  it('puts the files on the note that asks the person, and keeps them', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    const light = await upload(token, runId, 'light.png');
    const dark = await upload(token, runId, 'dark.png');

    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        sessionId: 'session_1',
        handover: {
          next: 'review',
          note: 'Here is the selector.',
          attachments: [light.id, dark.id],
        },
      })
      .expect(204);

    expect(
      await eventually(async () => {
        const files = await filesOnNotes(taskId);
        return files.length > 0 ? files : null;
      }),
    ).toEqual([
      { notePosition: 0, name: 'light.png' },
      { notePosition: 0, name: 'dark.png' },
    ]);
    expect(taken).toEqual(expect.arrayContaining([light.id, dark.id]));

    const inbox = bodyOf<{ readonly items: { taskId: string }[] }>(
      await http()
        .get(`/api/workspaces/${team.slug}/inbox`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    ).items;
    expect(inbox.some((each) => each.taskId === taskId)).toBe(true);
  });

  it('carries the run’s suggestion to close the task to the question in the inbox', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        sessionId: 'session_1',
        handover: {
          next: 'review',
          note: 'The retry already exists.',
          suggest: 'done',
        },
      })
      .expect(204);

    const asked = await eventually(async () => {
      const { items } = bodyOf<{
        readonly items: {
          readonly taskId: string;
          readonly lastNote: {
            readonly kind: string;
            readonly suggestsClosing: boolean;
          } | null;
        }[];
      }>(
        await http()
          .get(`/api/workspaces/${team.slug}/inbox`)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      );

      return items.find((each) => each.taskId === taskId)?.lastNote ?? null;
    });

    expect(asked).toMatchObject({ kind: 'asked', suggestsClosing: true });
  });

  it('puts the files on the note that passes the task to the next station', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    const shot = await upload(token, runId, 'light.png');

    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'ship', note: 'Built.', attachments: [shot.id] },
      })
      .expect(204);

    expect(
      await eventually(async () => {
        const files = await filesOnNotes(taskId);
        return files.length > 0 ? files : null;
      }),
    ).toEqual([{ notePosition: 0, name: 'light.png' }]);
  });

  it('reads a task whose file has a stored name that begins with a dot, and saves it again', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    const shot = await upload(token, runId, 'light.png');

    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'review', note: 'See this.', attachments: [shot.id] },
      })
      .expect(204);
    await eventually(async () => (await filesOnNotes(taskId))[0] ?? null);
    await db
      .update(schema.taskAttachment)
      .set({ name: '. .env' })
      .where(eq(schema.taskAttachment.id, shot.id));

    const tasks = app.get(DrizzleTaskRepository);
    const read = await tasks.find(TaskId.of(taskId));
    expect(read?.allAttachments.map((each) => each.name)).toEqual(['env']);

    if (read) {
      await tasks.save(read);
    }
    expect(await tasks.find(TaskId.of(taskId))).not.toBeNull();
  });

  it('refuses a handover with a file that was never uploaded', async () => {
    const { runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    const refused = await runner(token).post(`/api/runs/${runId}/completion`, {
      exitCode: 0,
      outcome: 'ended',
      handover: { next: 'review', attachments: [randomUUID()] },
    });

    expect(refused.status).toBe(422);
  });

  it('refuses a file another run uploaded', async () => {
    const first = await aTaskWithLeasedRun();
    const firstToken = await claimed(first.runId);
    const theirs = await upload(firstToken, first.runId, 'light.png');
    const second = await aTaskWithLeasedRun();
    const secondToken = await claimed(second.runId);

    const refused = await runner(secondToken).post(
      `/api/runs/${second.runId}/completion`,
      {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'review', attachments: [theirs.id] },
      },
    );

    expect(refused.status).toBe(422);
    expect(await filesOnNotes(second.taskId)).toEqual([]);
  });
});

describe('a handover note that says checks pass (R8-23)', () => {
  const encoded = (data: object) =>
    Buffer.from(JSON.stringify(data)).toString('base64');

  const ranCommand = (token: string, runId: string, command: string) =>
    runner(token)
      .post(`/api/runs/${runId}/events`, {
        events: [
          {
            seq: 1,
            type: 'harness.connected',
            at: new Date().toISOString(),
            data: encoded({
              protocol: 'acp/2',
              events: 1,
              session: 'session_1',
            }),
          },
          {
            seq: 2,
            type: 'tool.changed',
            at: new Date().toISOString(),
            data: encoded({
              id: 'toolu_1',
              name: 'Bash',
              kind: 'execute',
              title: command,
              status: 'completed',
              input: { command },
              output:
                ' RUN  v5.1.2 /workspace/cli\n\n\n Test Files  24 passed (24)\n      Tests  462 passed (462)\n   Start at  04:20:45\n   Duration  1.40s',
            }),
          },
        ],
      })
      .expect(204);

  const passedOnWith = async (command: string) => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await ranCommand(token, runId, command);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'ship', note: 'Sorted. `npm test` passes.' },
      })
      .expect(204);

    return eventually(async () => {
      const notes = await db
        .select({ body: schema.taskNote.body })
        .from(schema.taskNote)
        .where(eq(schema.taskNote.taskId, taskId));

      return notes.length > 0 ? notes.map((each) => each.body) : null;
    });
  };

  it('tells the next station and people what the run’s commands do not show', async () => {
    expect(await passedOnWith('npm test 2>&1 | tail -8')).toEqual([
      [
        'Sorted. `npm test` passes.',
        '',
        '**Spotlight could not confirm this note’s checks from the run’s commands.**',
        '- It says the tests pass, but the run piped its last test command, `npm test`, into `tail`, which hides whether it failed.',
        'Run them again before relying on the note.',
      ].join('\n'),
    ]);
  });

  it('leaves the note as the run wrote it where its commands show the pass', async () => {
    expect(await passedOnWith('npm test')).toEqual([
      'Sorted. `npm test` passes.',
    ]);
  });
});

describe('what a run says with a character Postgres refuses', () => {
  const NUL = String.fromCharCode(0);
  const HALF = '🚀'.slice(0, 1);

  it('keeps its journal and its handover note, with the character replaced', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/events`, {
        events: [
          {
            seq: 1,
            type: 'step.started',
            at: new Date().toISOString(),
            message: `Set up a${NUL}b`,
            data: Buffer.from('{"id":"s1"}').toString('base64'),
          },
        ],
      })
      .expect(204);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        sessionId: 'session_1',
        handover: { next: 'review', note: `Printed a${NUL}b and ${HALF}.` },
      })
      .expect(204);

    expect(
      await eventually(async () => {
        const notes = await db
          .select({ body: schema.taskNote.body })
          .from(schema.taskNote)
          .where(eq(schema.taskNote.taskId, taskId));

        return notes.length > 0 ? notes : null;
      }),
    ).toEqual([{ body: 'Printed a\uFFFDb and \uFFFD.' }]);
  });

  it('ends as failed, saying why', async () => {
    const { runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 1,
        outcome: 'failed',
        message: `Printed a${NUL}b and ${HALF}.`,
      })
      .expect(204);
  });
});
