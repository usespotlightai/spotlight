import { randomUUID } from 'node:crypto';

import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { RUNNER_READINESS } from '@runners/application/ports/runner-readiness.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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
} from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { parsedAs } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { listSetUp, seatTeam } from './support/team';

interface SkillFiles {
  readonly files: readonly { readonly path: string; readonly text: string }[];
}

interface Onboarding {
  readonly steps: readonly { readonly key: string; readonly done: boolean }[];
}

const secret = (name: string) => ({
  name,
  bindings: [{ host: 'api.linear.app', prefix: 'Bearer ' }],
  valueWo: 'lin_api_0123456789',
  valueWoVersion: 1,
});

describe('the setup skill for a person’s own agent (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>> & { workspaceId: string };

  const http = () => served(app);

  beforeAll(async () => {
    app = await openApp((module) =>
      module
        .overrideProvider(WORKSPACE_CONNECTIONS)
        .useValue({ isConnected: async () => true })
        .overrideProvider(RUNNER_READINESS)
        .useValue({
          readyToRun: async () => true,
          hasPlatformRunners: async () => false,
          platformPoolInjectsSecrets: async () => false,
          platformPoolSelfService: () => false,
        }),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const workspaceId = `skill-${randomUUID().slice(0, 8)}`;

    seat = { ...(await seatTeam(db, workspaceId)), workspaceId };
  });

  afterEach(async () => {
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, seat.workspaceId));
    await db
      .delete(schema.secretDataKey)
      .where(eq(schema.secretDataKey.workspaceId, seat.workspaceId));
    await db
      .delete(schema.workspaceToken)
      .where(eq(schema.workspaceToken.workspaceId, seat.workspaceId));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, seat.workspaceId));
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${seat.owner}`]));
    await seat.unseat();
  });

  it('serves the setup skill without a login, with this Spotlight’s address', async () => {
    const answer = await http().get('/api/local-skills/setup');
    const skill = parsedAs<SkillFiles>(answer.text).files.find(
      (each) => each.path === 'SKILL.md',
    );

    expect(answer.status).toBe(200);
    expect(skill?.text).toContain(
      `export SPOTLIGHT_URL=${publicUrlOf(app.get<Env>(ENV))}`,
    );
  });

  it('has no skill under another name', async () => {
    expect((await http().get('/api/local-skills/handover')).status).toBe(404);
  });

  it('ticks the configuration step and closes the setup list once configuration changes as code, not from the web, the CLI, a new token or a Terraform plan', async () => {
    const tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });
    await listSetUp(db, tasks, {
      workspaceId: seat.workspaceId,
      teamId: seat.workspaceId,
      owner: seat.owner,
    });

    const onboarding = async () =>
      parsedAs<Onboarding>(
        (
          await http()
            .get(`/api/teams/${seat.workspaceId}/configuration/onboarding`)
            .set(TEST_USER_HEADER, seat.owner)
        ).text,
      ).steps.find((each) => each.key === 'configuration')?.done;

    const created = (client: string, name: string) =>
      http()
        .post(`/api/v1/resources/workspaces/${seat.workspaceId}/secrets`)
        .set(TEST_USER_HEADER, seat.owner)
        .set('Spotlight-Client', client)
        .set('Idempotency-Key', randomUUID())
        .send(secret(name));

    expect((await created('web', 'FROM_THE_WEB')).status).toBe(201);
    expect((await created('cli/1.2.3', 'FROM_THE_CLI')).status).toBe(201);
    expect(
      (
        await http()
          .post(`/api/v1/resources/workspaces/${seat.workspaceId}/tokens`)
          .set(TEST_USER_HEADER, seat.owner)
          .set('Spotlight-Client', 'terraform-provider/0.2.0')
          .set('Idempotency-Key', randomUUID())
          .send({ name: 'apply', scopes: ['configure'] })
      ).status,
    ).toBe(201);
    const lock = {
      ID: 'plan-1',
      Operation: 'OperationTypePlan',
      Info: '',
      Who: 'ci@runner',
      Version: '1.17.0',
      Created: '2026-10-26T10:00:00Z',
      Path: '',
    };
    const state = `/api/terraform/workspaces/${seat.workspaceId}/states/default/lock`;
    expect(
      (await http().post(state).set(TEST_USER_HEADER, seat.owner).send(lock))
        .status,
    ).toBe(200);
    expect(
      (await http().delete(state).set(TEST_USER_HEADER, seat.owner).send(lock))
        .status,
    ).toBe(200);
    expect(await onboarding()).toBe(false);

    expect(
      (await created('terraform-provider/0.2.0', 'FROM_TERRAFORM')).status,
    ).toBe(201);
    expect(await onboarding()).toBe(true);
    await eventually(
      async () =>
        (await tasks.settingUpFor(TeamId.of(seat.workspaceId))) === null,
    );
  });
});
