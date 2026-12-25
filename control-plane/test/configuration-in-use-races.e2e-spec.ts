import { randomUUID } from 'node:crypto';

import { DeleteHarnessProfileCommand } from '@configuration/application/commands/delete-harness-profile.command';
import { DeleteHarnessProfileHandler } from '@configuration/application/commands/handlers/delete-harness-profile.handler';
import {
  CreateTeamJudgeHandler,
  UpdateTeamJudgeHandler,
} from '@configuration/application/commands/handlers/team-judge.handlers';
import {
  CreateTeamJudgeCommand,
  UpdateTeamJudgeCommand,
} from '@configuration/application/commands/team-judge.commands';
import { CreateHookCommand } from '@integrations/application/commands/create-hook.command';
import { DeleteIntegrationCommand } from '@integrations/application/commands/delete-integration.command';
import { CreateHookHandler } from '@integrations/application/commands/handlers/create-hook.handler';
import { DeleteIntegrationHandler } from '@integrations/application/commands/handlers/delete-integration.handler';
import { UpdateHookHandler } from '@integrations/application/commands/handlers/update-hook.handler';
import { UpdateHookCommand } from '@integrations/application/commands/update-hook.command';
import { CreateLineCommand } from '@lines/application/commands/create-line.command';
import { CreateLineHandler } from '@lines/application/commands/handlers/create-line.handler';
import { UpdateLineHandler } from '@lines/application/commands/handlers/update-line.handler';
import { UpdateLineCommand } from '@lines/application/commands/update-line.command';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { inArray, sql } from 'drizzle-orm';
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
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { definitionOf } from './support/line-definition';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const CAREFUL = {
  key: 'careful',
  permissions: { allow: ['read'], ask: [], deny: [] },
};

const CALM = { ...CAREFUL, key: 'calm' };

const GRAFANA = {
  key: 'grafana',
  files: {
    'SKILL.md':
      '---\nname: grafana\ndescription: Look up dashboards\n---\nSearch first.',
  },
};

const SEARCH = 'dashboards.search';

const DASHBOARDS = {
  integration: 'dashboards',
  name: 'Dashboards',
  actions: {
    search: {
      request: {
        method: 'GET',
        url: 'https://dashboards.example.com/api/search',
      },
    },
  },
  tools: {
    search: { description: 'Search dashboards', action: 'search' },
    find: { description: 'Find one dashboard', action: 'search' },
  },
};

const WITHOUT_SEARCH = {
  ...DASHBOARDS,
  tools: { find: DASHBOARDS.tools.find },
};

const hookOn = (tool: string) => ({
  key: 'audit',
  on: 'tool.used',
  match: { tools: [tool] },
  steps: [{ name: 'audit', request: { url: 'https://127.0.0.1/audit' } }],
  signing: {
    secret: `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`,
    secretVersion: 1,
  },
});

const JUDGE = {
  harness: 'claude-code',
  profile: CAREFUL.key,
  model: 'claude-opus-5-5',
  effort: 'high',
};

interface Made {
  readonly id: string;
  readonly version: number;
}

describe('configuration that is deleted while something starts to use it (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let context: DrizzleContext;
  let teamId: string;
  let owner: string;
  let unseat: () => Promise<void>;

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    context = app.get(DrizzleContext);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    teamId = `in-use-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, teamId);
    owner = seat.owner;
    unseat = seat.unseat;
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${owner}`]));
    await unseat();
  });

  const actor = () =>
    Actor.of(PersonPrincipal.of(UserId.of(owner)), Client.named(undefined));

  const created = async (kind: string, body: object): Promise<Made> => {
    const made = await served(app)
      .post(`/api/v1/resources/teams/${teamId}/${kind}`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send(body);

    expect(made.status).toBe(201);

    return bodyOf<Made>(made);
  };

  const deleted = (kind: string, made: Made) =>
    served(app)
      .delete(`/api/v1/resources/${kind}/${made.id}`)
      .set(TEST_USER_HEADER, owner)
      .set('If-Match', `"${made.version}"`);

  const changed = (kind: string, made: Made, body: object) =>
    served(app)
      .put(`/api/v1/resources/${kind}/${made.id}`)
      .set(TEST_USER_HEADER, owner)
      .set('If-Match', `"${made.version}"`)
      .send(body);

  const lineWith = (uses: object) => {
    const line = definitionOf(BUILT_IN_LINES[0]);
    const first = line.stations.find((each) => each.kind === 'work')?.key;

    return {
      ...line,
      stations: line.stations.map((station) =>
        station.key === first
          ? { ...station, harness: 'claude-code', ...uses }
          : station,
      ),
    };
  };

  const savingLine = (uses: object) => () =>
    app
      .get(CreateLineHandler)
      .execute(
        new CreateLineCommand(teamId, actor(), randomUUID(), lineWith(uses)),
      );

  // Only in this database: other test files run beside this one on the same server, and wait for locks of their own.
  const aLockIsAwaited = async () => {
    const { rows } = await db.execute(
      sql`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
    );

    return rows.length > 0;
  };

  // Runs the second while the first is done but not yet committed, until the second is through or waits for the first.
  const whileUncommitted = async <T>(
    first: () => Promise<unknown>,
    second: () => PromiseLike<T>,
  ): Promise<T> => {
    let hold = () => {};
    const held = new Promise<void>((resolve) => {
      hold = resolve;
    });
    let through = false;
    const running = held.then(second).finally(() => {
      through = true;
    });

    await context.inTransaction(async () => {
      await first();
      hold();
      await eventually(async () => through || (await aLockIsAwaited()));
    });

    return running;
  };

  it('keeps a profile that a line starts to name', async () => {
    const profile = await created('harness-profiles', CAREFUL);

    const answered = await whileUncommitted(
      savingLine({ profile: CAREFUL.key }),
      () => deleted('harness-profiles', profile),
    );

    expect(answered.status).toBe(409);
    expect(answered.body).toMatchObject({
      type: 'urn:spotlight:problem:in-use',
    });
  });

  it('keeps a skill that a line starts to enable', async () => {
    const skill = await created('skills', GRAFANA);

    const answered = await whileUncommitted(
      savingLine({ skills: [GRAFANA.key] }),
      () => deleted('skills', skill),
    );

    expect(answered.status).toBe(409);
    expect(answered.body).toMatchObject({
      type: 'urn:spotlight:problem:in-use',
    });
  });

  it('keeps a profile that a line starts to name when it is changed', async () => {
    const profile = await created('harness-profiles', CAREFUL);
    const line = await created('lines', lineWith({}));

    const answered = await whileUncommitted(
      () =>
        app
          .get(UpdateLineHandler)
          .execute(
            new UpdateLineCommand(
              line.id,
              actor(),
              line.version,
              lineWith({ profile: CAREFUL.key }),
            ),
          ),
      () => deleted('harness-profiles', profile),
    );

    expect(answered.status).toBe(409);
    expect(answered.body).toMatchObject({
      type: 'urn:spotlight:problem:in-use',
    });
  });

  it('keeps a profile that the team’s judge starts to use', async () => {
    const profile = await created('harness-profiles', CAREFUL);

    const answered = await whileUncommitted(
      () =>
        app
          .get(CreateTeamJudgeHandler)
          .execute(
            new CreateTeamJudgeCommand(teamId, actor(), randomUUID(), JUDGE),
          ),
      () => deleted('harness-profiles', profile),
    );

    expect(answered.status).toBe(409);
  });

  it('keeps a profile that the team’s judge changes to', async () => {
    const profile = await created('harness-profiles', CAREFUL);
    await created('harness-profiles', CALM);
    const judge = await created('team-judges', { ...JUDGE, profile: CALM.key });

    const answered = await whileUncommitted(
      () =>
        app
          .get(UpdateTeamJudgeHandler)
          .execute(
            new UpdateTeamJudgeCommand(judge.id, actor(), judge.version, JUDGE),
          ),
      () => deleted('harness-profiles', profile),
    );

    expect(answered.status).toBe(409);
  });

  it('makes no judge of a profile that is being deleted', async () => {
    const profile = await created('harness-profiles', CAREFUL);

    const answered = await whileUncommitted(
      () =>
        app
          .get(DeleteHarnessProfileHandler)
          .execute(
            new DeleteHarnessProfileCommand(
              profile.id,
              actor(),
              profile.version,
            ),
          ),
      () =>
        served(app)
          .post(`/api/v1/resources/teams/${teamId}/team-judges`)
          .set(TEST_USER_HEADER, owner)
          .set('Idempotency-Key', randomUUID())
          .send(JUDGE),
    );

    expect(answered.status).toBe(422);
  });

  const savingHook = (hook: object) => () =>
    app
      .get(CreateHookHandler)
      .execute(new CreateHookCommand(teamId, actor(), randomUUID(), hook));

  it('keeps an integration whose tool a line starts to enable', async () => {
    const integration = await created('integrations', DASHBOARDS);

    const answered = await whileUncommitted(
      savingLine({ tools: [SEARCH] }),
      () => deleted('integrations', integration),
    );

    expect(answered.status).toBe(409);
    expect(answered.body).toMatchObject({
      type: 'urn:spotlight:problem:in-use',
    });
  });

  it('keeps the tool of an integration that a line starts to enable', async () => {
    const integration = await created('integrations', DASHBOARDS);

    const answered = await whileUncommitted(
      savingLine({ tools: [SEARCH] }),
      () => changed('integrations', integration, WITHOUT_SEARCH),
    );

    expect(answered.status).toBe(409);
    expect(answered.body).toMatchObject({
      type: 'urn:spotlight:problem:in-use',
    });
  });

  it('keeps an integration whose tool a new hook starts to match', async () => {
    const integration = await created('integrations', DASHBOARDS);

    const answered = await whileUncommitted(savingHook(hookOn(SEARCH)), () =>
      deleted('integrations', integration),
    );

    expect(answered.status).toBe(409);
  });

  it('keeps the tool of an integration that a hook changes to', async () => {
    const integration = await created('integrations', DASHBOARDS);
    const hook = await created('hooks', hookOn('dashboards.find'));

    const answered = await whileUncommitted(
      () =>
        app
          .get(UpdateHookHandler)
          .execute(
            new UpdateHookCommand(
              hook.id,
              actor(),
              hook.version,
              hookOn(SEARCH),
            ),
          ),
      () => changed('integrations', integration, WITHOUT_SEARCH),
    );

    expect(answered.status).toBe(409);
  });

  it('makes no hook on a tool of an integration that is being deleted', async () => {
    const integration = await created('integrations', DASHBOARDS);

    const answered = await whileUncommitted(
      () =>
        app
          .get(DeleteIntegrationHandler)
          .execute(
            new DeleteIntegrationCommand(
              integration.id,
              actor(),
              integration.version,
            ),
          ),
      () =>
        served(app)
          .post(`/api/v1/resources/teams/${teamId}/hooks`)
          .set(TEST_USER_HEADER, owner)
          .set('Idempotency-Key', randomUUID())
          .send(hookOn(SEARCH)),
    );

    expect(answered.status).toBe(422);
  });
});
