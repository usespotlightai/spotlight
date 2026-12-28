import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { LetGoArtifacts } from '@work/application/events/handlers/let-go-artifacts.handler';
import { ARTIFACT_FILES } from '@work/application/ports/artifact-files.port';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { DrizzleArtifactRepository } from '@work/infrastructure/persistence/drizzle/repositories/artifact.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { aDispatch } from './support/runs';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const HOST = `host-artifacts-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'a'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const PAGE = '<script>document.title = "hi"</script>';

const uploads = new Map<string, Attachment>();
const discarded = new Set<string>();

const uploaded = (name = 'report.html', contentType = 'text/html'): string => {
  const id = randomUUID();
  uploads.set(id, Attachment.of({ id, name, contentType, size: PAGE.length }));

  return id;
};

interface Artifact {
  readonly id: string;
  readonly title: string;
  readonly agentId: string | null;
  readonly sharedWithTeam: boolean;
  readonly versions: readonly { number: number; format: string }[];
}

interface Links {
  readonly url: string;
  readonly downloadUrl: string;
}

let app: INestApplication;
let db: DrizzleDatabase;
let artifacts: DrizzleArtifactRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let mate: string;
let stranger: string;

const http = () => served(app);

const person = async (on: 'team' | 'workspace'): Promise<string> => {
  const id = `user_${randomUUID()}`;
  await db.insert(schema.user).values({
    id,
    name: id,
    email: `${id}@example.com`,
  });
  await db.insert(schema.workspaceMember).values({
    workspaceId: team.workspaceId.value,
    userId: id,
    role: 'member',
  });

  if (on === 'team') {
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      userId: id,
    });
  }

  return id;
};

interface Leased {
  readonly token: string;
  readonly runId: string;
  readonly chatId: string;
  readonly agentId: string;
}

const leasedFrom = async (
  scope: 'main' | 'private',
  agentId: string | null = randomUUID(),
): Promise<Leased> => {
  const chatId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.chat).values({
    id: chatId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    startedById: scope === 'main' ? null : team.owner.value,
    scope,
    agentId,
    title: 'Juno',
    harness: 'claude-code',
  });
  await db.insert(schema.chatMessage).values({
    chatId,
    position: 0,
    kind: 'message',
    body: 'Write the report.',
    at: new Date(),
    authorId: team.owner.value,
  });
  await db.insert(schema.run).values({
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'claude-code',
    requesterOwner: 'work',
    requesterKind: 'chat',
    requesterId: chatId,
    teamId: team.teamId.value,
    holdsTurn: false,
    gated: false,
    actsBeyondItself: true,
    asks: 'requester',
    listed: true,
    exclusive: true,
    workingCopyKey: `work/chat-${chatId}`,
    workingCopyRejoinable: true,
    workingCopyRestores: 'when-continuing',
    state: 'queued',
    spec: {
      checkouts: [],
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Write the report.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      chatId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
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

  return { token: assignment.token, runId, chatId, agentId: agentId ?? '' };
};

const publish = (
  leased: Leased,
  body: { file?: string; title?: string } = {},
) =>
  http()
    .post(`/api/runs/${leased.runId}/artifacts`)
    .set('Authorization', `Bearer ${leased.token}`)
    .send({ file: uploaded(), title: 'Report', ...body });

const base = () => `/api/teams/${team.teamId.value}/artifacts`;

const ofChat = async (
  leased: Leased,
  viewer: string,
): Promise<readonly Artifact[]> =>
  bodyOf<readonly Artifact[]>(
    await http()
      .get(`${base()}?chat=${leased.chatId}`)
      .set(TEST_USER_HEADER, viewer)
      .expect(200),
  );

const onlyOne = async (leased: Leased, viewer = team.owner.value) => {
  const found = await ofChat(leased, viewer);
  expect(found).toHaveLength(1);

  return present(found[0]);
};

const links = (id: string, viewer: string, version = 1) =>
  http()
    .get(`${base()}/${id}/versions/${version}/content`)
    .set(TEST_USER_HEADER, viewer);

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(ATTACHMENT_STORE)
      .useValue(
        partial<AttachmentStorePort>({
          received: async (_workspaceId, ids) =>
            ids.map((id) => present(uploads.get(id.value))),
          taken: async () => {},
          open: async () => ({
            bytes: new TextEncoder().encode(PAGE),
            contentType: 'text/html',
          }),
        }),
      )
      .overrideProvider(ARTIFACT_FILES)
      .useValue({
        discard: async (
          _workspaceId: unknown,
          ids: readonly { value: string }[],
        ) => {
          ids.forEach((each) => discarded.add(each.value));
        },
      }),
  );
  db = app.get(DRIZZLE);
  artifacts = app.get(DrizzleArtifactRepository);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `artifacts-${randomUUID().slice(0, 8)}`,
  );
  mate = await person('team');
  stranger = await person('workspace');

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
      name: 'artifacts-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 50,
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

describe('publishing an artifact', () => {
  it('publishes for the team from its chat, and adds a version under the same title', async () => {
    const leased = await leasedFrom('main');

    expect(bodyOf(await publish(leased).expect(201))).toEqual({
      title: 'Report',
      version: 1,
      sharedWithTeam: true,
    });
    const again = uploaded();
    expect(
      bodyOf(await publish(leased, { file: again }).expect(201)),
    ).toMatchObject({ version: 2 });
    expect(
      bodyOf(await publish(leased, { file: again }).expect(201)),
    ).toMatchObject({ version: 2 });

    const found = await onlyOne(leased, mate);
    expect(found.versions.map((each) => each.number)).toEqual([2, 1]);
    expect(found.agentId).toBe(leased.agentId);

    const ofAgent = bodyOf<readonly Artifact[]>(
      await http()
        .get(`${base()}?agent=${leased.agentId}`)
        .set(TEST_USER_HEADER, mate)
        .expect(200),
    );
    expect(ofAgent.map((each) => each.id)).toEqual([found.id]);
  });

  it('refuses a chat without an agent, another runner, and a file without a name to read', async () => {
    const plain = await leasedFrom('private', null);
    const other = await leasedFrom('main');

    await publish(plain).expect(409);
    await publish({ ...plain, token: other.token }).expect(404);
    await http()
      .post(`/api/runs/${other.runId}/artifacts`)
      .set('Authorization', `Bearer ${other.token}`)
      .send({})
      .expect(422);
    await http().post(`/api/runs/${other.runId}/artifacts`).expect(401);
  });

  it('keeps both of two versions published at the same time, or refuses one', async () => {
    const leased = await leasedFrom('main');
    const answers = await Promise.all([publish(leased), publish(leased)]);
    const made = answers.filter((each) => each.status === 201).length;

    expect(
      answers.map((each) => each.status).every((s) => s === 201 || s === 409),
    ).toBe(true);
    expect((await onlyOne(leased)).versions).toHaveLength(made);
  });
});

describe('opening an artifact', () => {
  it('keeps a private one to its person until they share it', async () => {
    const leased = await leasedFrom('private');
    await publish(leased).expect(201);
    const own = await onlyOne(leased);

    expect(own.sharedWithTeam).toBe(false);
    expect(await ofChat(leased, mate)).toEqual([]);
    await http()
      .get(`${base()}/${own.id}`)
      .set(TEST_USER_HEADER, mate)
      .expect(404);
    await links(own.id, mate).expect(404);
    await http()
      .post(`${base()}/${own.id}/share`)
      .set(TEST_USER_HEADER, mate)
      .expect(404);
    await http()
      .delete(`${base()}/${own.id}`)
      .set(TEST_USER_HEADER, mate)
      .expect(404);

    await http()
      .post(`${base()}/${own.id}/share`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);
    await publish(leased).expect(201);

    expect((await onlyOne(leased, mate)).versions).toHaveLength(2);
    expect(await ofChat(leased, stranger)).toEqual([]);
    await http()
      .get(`${base()}/${own.id}`)
      .set(TEST_USER_HEADER, stranger)
      .expect(404);
    await http().get(`${base()}/${own.id}`).expect(401);
  });

  it('serves the content without a session, isolated, for as long as the person can open it', async () => {
    const leased = await leasedFrom('main');
    await publish(leased).expect(201);
    const { id } = await onlyOne(leased);
    const leaving = await person('team');
    const signed = bodyOf<Links>(await links(id, leaving).expect(200));

    const shown = await http().get(signed.url).expect(200);

    expect(shown.text).toBe(PAGE);
    expect(shown.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(shown.headers['content-security-policy']).toMatch(
      /^sandbox allow-scripts; default-src 'none'/,
    );
    expect(shown.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(shown.headers['cache-control']).toBe('private, no-store');
    expect(
      (await http().get(signed.downloadUrl).expect(200)).headers[
        'content-disposition'
      ],
    ).toMatch(/^attachment;/);

    await http().get(`${signed.url}x`).expect(404);
    await links(id, mate, 9).expect(404);
    await db
      .delete(schema.teamMember)
      .where(eq(schema.teamMember.userId, leaving));
    await http().get(signed.url).expect(404);
  });
});

describe('deleting an artifact', () => {
  it('lets any member delete one of the team, with its stored files', async () => {
    const leased = await leasedFrom('main');
    const file = uploaded();
    await publish(leased, { file }).expect(201);
    const { id } = await onlyOne(leased);
    const signed = bodyOf<Links>(await links(id, mate).expect(200));

    await http()
      .delete(`${base()}/${id}`)
      .set(TEST_USER_HEADER, mate)
      .expect(204);

    await http().get(signed.url).expect(404);
    await http().get(`${base()}/${id}`).set(TEST_USER_HEADER, mate).expect(404);
    expect(
      await db
        .select()
        .from(schema.attachmentClaim)
        .where(eq(schema.attachmentClaim.id, file)),
    ).toEqual([]);
    await eventually(async () => discarded.has(file));
  });

  it('follows its agent and its chat', async () => {
    const letGo = app.get(LetGoArtifacts);
    const agentId = randomUUID();
    const main = await leasedFrom('main', agentId);
    const own = await leasedFrom('private', agentId);
    await publish(main).expect(201);
    await publish(own, { title: 'Mine' }).expect(201);
    await publish(own, { title: 'Shared' }).expect(201);
    const shared = present(
      (await ofChat(own, team.owner.value)).find(
        (each) => each.title === 'Shared',
      ),
    );
    await http()
      .post(`${base()}/${shared.id}/share`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);

    await letGo.ofAgent(AgentId.of(agentId));

    expect(await ofChat(main, mate)).toEqual([]);
    const kept = await onlyOne(own);
    expect([kept.title, kept.agentId]).toEqual(['Mine', null]);

    await letGo.ofChat(ChatId.of(own.chatId));
    expect(await ofChat(own, team.owner.value)).toEqual([]);
  });

  it('refuses a change to an artifact that changed since it was read', async () => {
    const leased = await leasedFrom('main');
    await publish(leased).expect(201);
    const read = present(
      await artifacts.find(ArtifactId.of((await onlyOne(leased)).id)),
    );
    const next = (runId: string) =>
      read.republish({
        file: Attachment.of({ id: randomUUID(), name: 'a.md', size: 1 }),
        runId: RunId.of(runId),
        at: new Date(),
      });

    await artifacts.save(next('run_2'));

    await expect(artifacts.save(next('run_3'))).rejects.toThrow(
      'changed at the same time',
    );
    await expect(
      app
        .get(DrizzleContext)
        .inTransaction(() => artifacts.remove(read.deleted())),
    ).rejects.toThrow('changed at the same time');
  });
});
