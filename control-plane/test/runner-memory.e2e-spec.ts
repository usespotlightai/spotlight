import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';
import {
  TRIAL_PLANNED_MEMORIES,
  type TrialPlannedMemoriesPort,
} from '@work/application/ports/trial-planned-memories.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import {
  connected,
  entryOf,
  type HarnessEvent,
  said,
  toolChanged,
} from './support/harness-events';
import { type SeededMemory, seedMemory } from './support/memories';
import { deleteRunnersOf } from './support/runners';
import {
  aDispatch,
  aTrial,
  requestedByReplay,
  requestedByTask,
} from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface Recalled {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
  readonly content: string;
  readonly stoodUntil: string | null;
}

interface Proposed {
  readonly id: string;
  readonly body: string;
  readonly state: string;
  readonly scope: string;
  readonly repository: string | null;
  readonly paths: readonly string[];
  readonly forgets: { readonly key: string; readonly reason: string } | null;
  readonly draft: {
    readonly key: string;
    readonly writable: boolean;
    readonly text: string;
    readonly hcl: string;
  };
  readonly steps: readonly { readonly index: number; readonly kind: string }[];
}

const HOST = `host-memory-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'m'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();

const plannedOfRuns = new Map<string, readonly PlannedMemorySet[]>();

const plannedMemories: TrialPlannedMemoriesPort = {
  ofTrial: async (run) => plannedOfRuns.get(run.value) ?? [],
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let other: Awaited<ReturnType<typeof createTeam>>;
let runId: string;
let token: string;

const http = () => served(app);

const journalled = async (seq: number, event: HarnessEvent) => {
  await http()
    .post(`/api/runs/${runId}/events`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      events: [
        entryOf(
          seq,
          new Date(Date.UTC(2026, 8, 27, 10, 0, seq)).toISOString(),
          event,
        ),
      ],
    })
    .expect(204);
};

const recall = (words: string, as = token) =>
  http()
    .post(`/api/runs/${runId}/memories/recall`)
    .set('Authorization', `Bearer ${as}`)
    .send({ words });

const read = (key: string) =>
  http()
    .post(`/api/runs/${runId}/memories/read`)
    .set('Authorization', `Bearer ${token}`)
    .send({ key });

const remember = (body: Record<string, unknown>) =>
  http()
    .post(`/api/runs/${runId}/memories`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);

const seeded = (
  memory: Omit<SeededMemory, 'workspaceId' | 'teamId'>,
  of = team,
) =>
  seedMemory(db, {
    workspaceId: of.workspaceId.value,
    teamId: of.teamId.value,
    ...memory,
  });

const ended = async (revisionId: string, at = new Date()): Promise<void> => {
  await db
    .update(schema.memoryRevision)
    .set({ stoodUntil: at })
    .where(eq(schema.memoryRevision.id, revisionId));
};

const claimed = async (host = HOST): Promise<string> => {
  await http()
    .put(`/api/hosts/${host}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 1,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'dev', models: [] }],
        },
      ],
    })
    .expect(200);

  return bodyOf<{ token: string }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host, image: IMAGE })
      .expect(200),
  ).token;
};

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(TRIAL_PLANNED_MEMORIES).useValue(plannedMemories),
  );
  db = app.get(DRIZZLE);
  const tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `recall-${randomUUID().slice(0, 8)}`);
  other = await createTeam(db, tasks, `elsewhere-${randomUUID().slice(0, 8)}`);

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: randomUUID(),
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
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 2,
      kind: 'completed',
    },
  ]);
  await db
    .insert(schema.lineRepository)
    .values({ lineId: DELIVERY, repository: 'acme/api' });

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);

  runId = randomUUID();
  await db.insert(schema.run).values({
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(team.list.id.value, { teamId: team.teamId.value }),
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      checkouts: [{ remote: 'spotlight:repository', path: 'api' }],
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the uploads.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId: team.list.id.value,
      stationId: BUILD,
    }),
  );
  token = await claimed();

  await journalled(1, connected());
  await journalled(2, said('A queue needs a worker we do not run.'));
  await journalled(
    3,
    toolChanged({
      id: 'toolu_1',
      title: 'spotlight remember --body "Uploads retry in the request."',
      kind: 'execute',
      status: 'pending',
    }),
  );
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('recalling what the team remembers from inside a run', () => {
  let standing: Awaited<ReturnType<typeof seeded>>;
  let atStation: Awaited<ReturnType<typeof seeded>>;

  beforeAll(async () => {
    standing = await seeded({
      name: 'upload-retries',
      body: 'Uploads retry in the request, never from a queue.',
    });
    const gone = await seeded({
      name: 'upload-twice',
      body: 'Uploads retry twice before they fail.',
    });
    await ended(gone.revisionId);
    atStation = await seeded({
      name: 'branch-names',
      body: 'Name branches after the ticket.',
      line: { key: 'delivery', id: DELIVERY },
      station: { key: 'build', id: BUILD },
    });
    await seeded(
      {
        name: 'upload-gateway',
        body: 'Uploads go through the other team’s gateway.',
      },
      other,
    );
  });

  it('finds a standing memory by a word in it, and nothing gone or of another team', async () => {
    const found = await recall('upload');

    expect(found.status).toBe(200);
    expect(bodyOf<Recalled[]>(found).map((each) => each.key)).toEqual([
      standing.key,
    ]);
  });

  it('prints one memory in full by its key, its file byte for byte', async () => {
    const one = await read(atStation.key);

    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({
      key: 'delivery/build/branch-names',
      body: 'Name branches after the ticket.',
      content: atStation.content,
      revisionId: atStation.revisionId,
      stoodUntil: null,
    });
  });

  it('knows no memory of another team by its key, and rejects what is not a key', async () => {
    expect((await read('upload-gateway')).status).toBe(404);
    expect((await read('Not A Key')).status).toBe(422);
    expect((await recall('   ')).status).toBe(422);
  });

  it('answers only the runner with the lease on the run', async () => {
    expect((await recall('upload', 'not-a-runner-token')).status).toBe(401);
    expect(
      (
        await http()
          .post(`/api/runs/${randomUUID()}/memories/recall`)
          .set('Authorization', `Bearer ${token}`)
          .send({ words: 'upload' })
      ).status,
    ).toBe(404);
  });
});

describe('recalling from inside a trial of a run', () => {
  it('finds what stood when the original ran, not what stands now', async () => {
    const original = await seeded({
      name: 'keyring',
      body: 'Trial builds sign with the original keyring.',
      stoodFrom: new Date(Date.now() - 60_000),
    });
    const asOf = new Date();
    await ended(original.revisionId, new Date(asOf.getTime() + 1));
    await seeded({
      name: 'new-keyring',
      body: 'Trial builds sign with the new keyring.',
      stoodFrom: new Date(asOf.getTime() + 1),
    });

    const trialId = randomUUID();
    await db.insert(schema.run).values({
      id: trialId,
      workspaceId: team.workspaceId.value,
      ...requestedByReplay(trialId, team.teamId.value),
      harness: 'dev',
      state: 'queued',
      placement: [['linux']],
      spec: {
        checkouts: [{ remote: 'spotlight:repository', path: 'api' }],
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the uploads.',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
    });
    await db.insert(schema.dispatch).values(
      aTrial({
        runId: trialId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        basedOn: runId,
        taskId: team.list.id.value,
        stationId: BUILD,
        asOf,
        repositories: [{ path: 'api', repository: 'acme/api' }],
      }),
    );
    const trialToken = await claimed(`${HOST}-trial`);
    const bodiesFound = async (as: string, of: string) =>
      bodyOf<Recalled[]>(
        await http()
          .post(`/api/runs/${of}/memories/recall`)
          .set('Authorization', `Bearer ${as}`)
          .send({ words: 'keyring' })
          .expect(200),
      ).map((each) => each.body);

    expect(await bodiesFound(trialToken, trialId)).toEqual([
      'Trial builds sign with the original keyring.',
    ]);
    expect(await bodiesFound(token, runId)).toEqual([
      'Trial builds sign with the new keyring.',
    ]);
  });
});

describe('remembering from inside a run', () => {
  it('proposes a memory that cites the step it was requested from, beside the run in the inbox', async () => {
    const proposed = await remember({
      body: 'Uploads retry in the request.',
      paths: ['api/src/uploads'],
    });

    expect(proposed.status).toBe(201);
    expect(proposed.body).toMatchObject({
      body: 'Uploads retry in the request.',
      state: 'proposed',
      scope: 'line',
      repository: 'acme/api',
      paths: ['src/uploads'],
      forgets: null,
      pullRequest: null,
      draft: { key: 'delivery/uploads-retry-in-the-request', writable: false },
    });
    expect(bodyOf<Proposed>(proposed).draft.text).toContain(
      'Uploads retry in the request.',
    );
    expect(bodyOf<Proposed>(proposed).draft.hcl).toContain(
      'resource "spotlight_memories"',
    );
    expect(bodyOf<Proposed>(proposed).steps.map((each) => each.kind)).toEqual([
      'remember',
    ]);

    const review = await http()
      .get(
        `/api/teams/${team.teamId.value}/tasks/${team.list.id.value}/runs/${runId}/memories`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200);
    expect(
      bodyOf<{ memories: Proposed[] }>(review).memories.map(
        (each) => each.body,
      ),
    ).toContain('Uploads retry in the request.');

    await eventually(async () => {
      const items = bodyOf<{
        readonly items: {
          parts?: { form: string | null; about: string | null }[];
        }[];
      }>(
        await http()
          .get(`/api/workspaces/${team.slug}/inbox`)
          .set(TEST_USER_HEADER, team.owner.value),
      ).items;

      return items.some((each) =>
        (each.parts ?? []).some(
          (part) => part.form === 'memories' && part.about === runId,
        ),
      );
    });
  });

  it('proposes the same memory once, however often it is requested', async () => {
    const first = await remember({ body: 'Staging needs a restart.' });
    const again = await remember({ body: 'Staging needs a restart.' });

    expect(bodyOf<Proposed>(again).id).toBe(bodyOf<Proposed>(first).id);
  });

  it('rejects a scope or a path it cannot take, saying what would work', async () => {
    const nowhere = await remember({ scope: 'galaxy', body: 'Something.' });
    const elsewhere = await remember({
      body: 'Something.',
      paths: ['docs/readme.md'],
    });

    expect(nowhere.status).toBe(422);
    expect(elsewhere.status).toBe(422);
    expect(bodyOf<{ message: string }>(elsewhere).message).toContain('(api)');
  });
});

describe('forgetting from inside a run', () => {
  const forget = (key: string, because: unknown) =>
    http()
      .post(`/api/runs/${runId}/memories/forget`)
      .set('Authorization', `Bearer ${token}`)
      .send({ key, because });

  it('proposes to forget a standing memory by its key, with the reason', async () => {
    const memory = await seeded({
      name: 'worker-restart',
      body: 'Deploys need the worker restarted by hand.',
      line: { key: 'delivery', id: DELIVERY },
    });

    const proposed = await forget(
      memory.key,
      'The worker reloads its limits on deploy.',
    ).expect(201);

    expect(proposed.body).toMatchObject({
      state: 'proposed',
      body: 'Deploys need the worker restarted by hand.',
      forgets: {
        key: 'delivery/worker-restart',
        reason: 'The worker reloads its limits on deploy.',
      },
    });
  });

  it('refuses no reason, a memory that no longer stands, and what is not a key', async () => {
    const memory = await seeded({
      name: 'tuesday-releases',
      body: 'Releases go out on Tuesdays.',
    });
    await forget(memory.key, '').expect(422);
    await ended(memory.revisionId);

    await forget(memory.key, 'Releases go out every day.').expect(404);
    await forget('nothing-here', 'Gone.').expect(404);
    await forget('Not A Key', 'Gone.').expect(422);
  });
});

describe('recording what the run showed its agent', () => {
  const delivered = (keys: unknown) =>
    http()
      .post(`/api/runs/${runId}/memories/delivered`)
      .set('Authorization', `Bearer ${token}`)
      .send({ keys });

  it('accepts the keys of the memories it showed, and rejects what is not a key', async () => {
    const memory = await seeded({
      name: 'cents',
      body: 'Billing reads amounts in cents.',
    });

    await delivered([memory.key]).expect(204);
    await delivered(['Not A Key']).expect(422);
  });
});

describe('what the run remembered, as a person sees it', () => {
  const remembered = () =>
    http()
      .get(`/api/teams/${team.teamId.value}/runs/${runId}/memories`)
      .set(TEST_USER_HEADER, team.owner.value);

  it('shows what the run recalled and what it proposed', async () => {
    const body = await eventually(async () => {
      const read = bodyOf<{
        briefed: Recalled[];
        recalled: Recalled[];
        proposed: Proposed[];
      }>(await remembered().expect(200));

      return read.recalled.length >= 2 && read;
    });

    expect(body.briefed).toEqual([]);
    expect(body.recalled.map((each) => each.key)).toEqual(
      expect.arrayContaining(['upload-retries', 'delivery/build/branch-names']),
    );
    expect(body.proposed.map((each) => each.body)).toEqual(
      expect.arrayContaining([
        'Uploads retry in the request.',
        'Staging needs a restart.',
      ]),
    );
  });

  it('shows a run’s memories to nobody outside its team', async () => {
    const theirs = await http()
      .get(`/api/teams/${other.teamId.value}/runs/${runId}/memories`)
      .set(TEST_USER_HEADER, other.owner.value);

    expect(theirs.status).toBe(404);
  });
});

describe('the team’s memory laid out in the run’s workspace', () => {
  interface MemoryFile {
    readonly path: string;
    readonly body: string;
    readonly key: string;
  }

  const filesOf = async (): Promise<MemoryFile[]> =>
    bodyOf<MemoryFile[]>(
      await http()
        .get(`/api/runs/${runId}/memory-files`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
    );

  it('writes every standing memory that applies to the run under its key, byte for byte, and none of another line or team', async () => {
    const elsewhere = await seeded({
      name: 'friday-ships',
      body: 'The default line ships on Fridays.',
      line: { key: team.line.key.value, id: team.line.id.value },
    });
    const here = await seeded({
      name: 'upload-redis',
      body: 'The upload worker needs Redis.',
      line: { key: 'delivery', id: DELIVERY },
      repository: 'acme/api',
      paths: ['src/uploads'],
    });

    const files = await filesOf();

    expect(files.find((each) => each.key === here.key)).toMatchObject({
      path: '.spotlight/memory/delivery/upload-redis.md',
      body: here.content,
    });
    expect(files.some((each) => each.key === elsewhere.key)).toBe(false);
    expect(files.some((each) => each.body.includes('other team'))).toBe(false);
    expect(
      files.every((each) => each.path.startsWith('.spotlight/memory/')),
    ).toBe(true);
  });

  it('answers only the runner with the lease on the run', async () => {
    const missing = await http()
      .get(`/api/runs/${randomUUID()}/memory-files`)
      .set('Authorization', `Bearer ${token}`);

    expect(missing.status).toBe(404);
  });

  it('counts a memory file the run read as recalled once the run ends', async () => {
    const file = firstOf(
      (await filesOf()).filter((each) => each.key === 'delivery/upload-redis'),
    );

    await journalled(
      4,
      toolChanged({
        id: 'toolu_read',
        title: `cat ${file?.path}`,
        kind: 'execute',
        status: 'completed',
      }),
    );
    await http()
      .post(`/api/runs/${runId}/completion`)
      .set('Authorization', `Bearer ${token}`)
      .send({ exitCode: 0, outcome: 'ended' })
      .expect(204);

    await eventually(async () => {
      const read = bodyOf<{ recalled: Recalled[] }>(
        await http()
          .get(`/api/teams/${team.teamId.value}/runs/${runId}/memories`)
          .set(TEST_USER_HEADER, team.owner.value),
      );
      return read.recalled.some((each) => each.key === 'delivery/upload-redis');
    });
  });
});

describe('a trial of a run that replays a plan’s memory sets', () => {
  it('gets the planned files in place of what stood at their scope, in its folder, by recall and by key', async () => {
    const asOf = new Date();
    await seeded({
      name: 'retries',
      body: 'Uploads retry forever on the delivery line.',
      line: { key: 'delivery', id: DELIVERY },
      stoodFrom: new Date(asOf.getTime() - 60_000),
    });

    const trialId = randomUUID();
    const planned =
      '---\nrepository: acme/api\n---\nUploads retry three times on the delivery line.\n';
    plannedOfRuns.set(trialId, [
      { line: 'delivery', station: null, files: { uploads: planned } },
    ]);
    await db.insert(schema.run).values({
      id: trialId,
      workspaceId: team.workspaceId.value,
      ...requestedByReplay(trialId, team.teamId.value),
      harness: 'dev',
      state: 'queued',
      placement: [['linux']],
      spec: {
        checkouts: [{ remote: 'spotlight:repository', path: 'api' }],
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the uploads.',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
    });
    await db.insert(schema.dispatch).values(
      aTrial({
        runId: trialId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        basedOn: runId,
        taskId: team.list.id.value,
        stationId: BUILD,
        asOf,
        repositories: [{ path: 'api', repository: 'acme/api' }],
      }),
    );
    const trialToken = await claimed(`${HOST}-planned`);
    const asTrial = (path: string) =>
      http()
        .post(`/api/runs/${trialId}/memories/${path}`)
        .set('Authorization', `Bearer ${trialToken}`);

    const recalled = bodyOf<Recalled[]>(
      await asTrial('recall').send({ words: 'uploads retry' }).expect(200),
    );
    const files = bodyOf<{ path: string; body: string; key: string }[]>(
      await http()
        .get(`/api/runs/${trialId}/memory-files`)
        .set('Authorization', `Bearer ${trialToken}`)
        .expect(200),
    );

    expect(recalled.map((each) => each.body)).toContain(
      'Uploads retry three times on the delivery line.',
    );
    expect(recalled.map((each) => each.body)).not.toContain(
      'Uploads retry forever on the delivery line.',
    );
    expect(
      bodyOf<Recalled>(
        await asTrial('read').send({ key: 'delivery/uploads' }).expect(200),
      ).content,
    ).toBe(planned);
    await asTrial('read').send({ key: 'delivery/retries' }).expect(404);
    expect(
      files.filter(
        (each) =>
          each.key.split('/').length === 2 && each.key.startsWith('delivery/'),
      ),
    ).toEqual([
      expect.objectContaining({
        path: '.spotlight/memory/delivery/uploads.md',
        body: planned,
      }),
    ]);
  });
});
