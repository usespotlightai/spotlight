import { randomUUID } from 'node:crypto';

import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { CONFIGURATION_AS_CODE } from '@identity/application/ports/configuration-as-code.port';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { PlatformPools } from '@runners/application/services/platform-pools.service';
import {
  HARNESS_LAUNCH,
  type HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import {
  HARNESS_KEYS,
  type HarnessKeysPort,
} from '@secrets/application/ports/harness-keys.port';
import {
  MODEL_KEY_CHECKS,
  type ModelKeyVerdict,
} from '@secrets/application/ports/model-key-checks.port';
import {
  SECRET_INJECTION,
  type SecretInjectionPort,
} from '@secrets/application/ports/secret-injection.port';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ReconcileSetup } from '@work/application/services/reconcile-setup.service';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, inArray } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf, parsedAs } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { listSetUp, seatTeam } from './support/team';

const ADMIN_TOKEN = 'a'.repeat(32);

const KEY = 'sk-ant-api03-not-a-real-key';

interface Onboarding {
  readonly steps: readonly {
    readonly key: string;
    readonly description: string;
    readonly done: boolean;
  }[];
}

describe('the model key of a workspace on the platform pool (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>> & { workspaceId: string };
  let verdict: ModelKeyVerdict;

  const http = () => served(app);

  const setKey = (key: unknown, user = seat.owner) =>
    http()
      .put(`/api/workspaces/${seat.workspaceId}/model-key`)
      .set(TEST_USER_HEADER, user)
      .send({ key });

  const shownKeyStep = async (user = seat.owner) => {
    const answered = await http()
      .get(`/api/teams/${seat.workspaceId}/configuration/onboarding`)
      .set(TEST_USER_HEADER, user)
      .expect(200);

    return parsedAs<Onboarding>(answered.text).steps.find(
      (each) => each.key === 'model-key',
    );
  };

  const keyStep = async (user = seat.owner) => (await shownKeyStep(user))?.done;

  const setPool = (change: object) =>
    http()
      .put(`/api/admin/workspaces/${seat.workspaceId}/platform-pool`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send(change)
      .expect(200);

  beforeAll(async () => {
    app = await openApp(
      (module) =>
        module
          .overrideProvider(WORKSPACE_CONNECTIONS)
          .useValue({ isConnected: async () => true })
          .overrideProvider(CONFIGURATION_AS_CODE)
          .useValue({ changedAsCodeIn: async () => true })
          .overrideProvider(MODEL_KEY_CHECKS)
          .useValue({ check: async () => verdict }),
      {
        env: {
          SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN,
          SPOTLIGHT_PLATFORM_POOL_URL: 'http://127.0.0.1:9/provision',
          SPOTLIGHT_PLATFORM_POOL_SECRET: `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`,
          SPOTLIGHT_PLATFORM_POOL_LABELS: [],
          SPOTLIGHT_PLATFORM_POOL_EGRESS: 'spotlight',
          SPOTLIGHT_PLATFORM_POOL_ALLOWS: ['secrets'],
          SPOTLIGHT_PLATFORM_POOL_INITIALLY: 'disabled',
          SPOTLIGHT_PLATFORM_EGRESS_URL: 'https://egress.example.com',
          SPOTLIGHT_PLATFORM_EGRESS_TOKEN: 'e'.repeat(32),
        },
      },
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const workspaceId = `key-${randomUUID().slice(0, 8)}`;

    verdict = 'accepted';
    seat = { ...(await seatTeam(db, workspaceId)), workspaceId };
    await app.get(PlatformPools).add(WorkspaceId.of(workspaceId));
  });

  afterEach(async () => {
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, seat.workspaceId));
    await db
      .delete(schema.secretDataKey)
      .where(eq(schema.secretDataKey.workspaceId, seat.workspaceId));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, seat.workspaceId));
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${seat.owner}`]));
    await seat.unseat();
  });

  it('is a setup step only while the platform pool is on and may take secrets', async () => {
    expect(await keyStep()).toBeUndefined();

    await setPool({ enabled: true });
    expect(await keyStep()).toBe(false);
    expect(await keyStep(seat.member)).toBe(false);

    await setPool({ allowsSecrets: false });
    expect(await keyStep()).toBeUndefined();
  });

  it('is stored as the secret that a harness reads, ticks the step and closes the setup list, and is never returned', async () => {
    const tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });
    await listSetUp(db, tasks, {
      workspaceId: seat.workspaceId,
      teamId: seat.workspaceId,
      owner: seat.owner,
    });
    await setPool({ enabled: true });

    const set = await setKey(KEY);

    expect(set.status).toBe(204);
    expect(set.text).toBe('');
    expect(await keyStep()).toBe(true);
    await eventually(
      async () =>
        (await tasks.settingUpFor(TeamId.of(seat.workspaceId))) === null,
    );

    const listed = await http()
      .get(`/api/workspaces/${seat.workspaceId}/secrets`)
      .set(TEST_USER_HEADER, seat.owner)
      .expect(200);

    expect(listed.text).not.toContain(KEY);
    expect(bodyOf<{ name: string }[]>(listed)).toMatchObject([
      { name: 'ANTHROPIC_API_KEY', valueOrigin: 'spotlight' },
    ]);
    expect(app.get<HarnessKeysPort>(HARNESS_KEYS).names()).toEqual(
      expect.arrayContaining([
        'ANTHROPIC_API_KEY',
        'OPENAI_API_KEY',
        'CODEX_API_KEY',
      ]),
    );

    const { injected } = await app
      .get<SecretInjectionPort>(SECRET_INJECTION)
      .forSpotlight({
        workspaceId: seat.workspaceId,
        secrets: ['ANTHROPIC_API_KEY'],
        url: 'https://api.anthropic.com/v1/messages',
      });

    expect(injected.map((each) => [each.name, each.value.revealed()])).toEqual([
      ['x-api-key', KEY],
    ]);
  });

  it('is ticked only by a key that the default harness reads, and follows that harness', async () => {
    await setPool({ enabled: true });
    expect((await setKey('sk-proj-not-a-real-key')).status).toBe(204);

    expect(await shownKeyStep()).toMatchObject({
      done: false,
      description:
        'Your OpenAI key is saved, but Claude Code, the default, needs a key from Anthropic.',
    });

    const byDefault = vi
      .spyOn(app.get<HarnessLaunchPort>(HARNESS_LAUNCH), 'defaultHarness')
      .mockReturnValue(HarnessId.of('codex'));

    try {
      expect(await shownKeyStep()).toMatchObject({
        done: true,
        description: 'Codex, the default, needs a key from OpenAI.',
      });
    } finally {
      byDefault.mockRestore();
    }

    expect(await keyStep()).toBe(false);
  });

  it('keeps the setup list open with a key that does not fit, and closes it with one that does', async () => {
    const tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });
    const settingUp = () => tasks.settingUpFor(TeamId.of(seat.workspaceId));
    await listSetUp(db, tasks, {
      workspaceId: seat.workspaceId,
      teamId: seat.workspaceId,
      owner: seat.owner,
    });
    await setPool({ enabled: true });
    expect((await setKey('sk-proj-not-a-real-key')).status).toBe(204);

    await app
      .get(ReconcileSetup)
      .forWorkspace(WorkspaceId.of(seat.workspaceId));
    expect(await settingUp()).not.toBeNull();

    expect((await setKey(KEY)).status).toBe(204);
    expect(await keyStep()).toBe(true);
    await eventually(async () => (await settingUp()) === null);
  });

  it('closes the setup list when the platform pool that needed a key is turned off', async () => {
    const tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });
    await listSetUp(db, tasks, {
      workspaceId: seat.workspaceId,
      teamId: seat.workspaceId,
      owner: seat.owner,
    });
    await db.insert(schema.runnerPool).values({
      id: randomUUID(),
      workspaceId: seat.workspaceId,
      key: 'own',
      provisionUrl: 'https://provision.example.com/runs',
      provisionSecret: 'sealed',
    });
    await setPool({ enabled: true });
    expect(await keyStep()).toBe(false);

    await setPool({ enabled: false });

    await eventually(
      async () =>
        (await tasks.settingUpFor(TeamId.of(seat.workspaceId))) === null,
    );
  });

  it('is not stored when its provider refuses it or does not answer', async () => {
    await setPool({ enabled: true });

    verdict = 'refused';
    const refused = await setKey(KEY);
    verdict = 'unanswered';
    const unanswered = await setKey(KEY);

    expect(refused.status).toBe(422);
    expect(bodyOf<{ message: string }>(refused).message).toBe(
      'Anthropic does not accept this key.',
    );
    expect(unanswered.status).toBe(502);
    expect(`${refused.text}${unanswered.text}`).not.toContain(KEY);
    expect(await keyStep()).toBe(false);
  });

  it('is refused from a member, and when it is no such key', async () => {
    const member = await setKey(KEY, seat.member);
    const other = await setKey('hunter2hunter2');

    expect(member.status).toBe(403);
    expect(other.status).toBe(422);
    expect(other.text).not.toContain('hunter2');
    expect((await setKey(7)).status).toBe(422);
  });
});
