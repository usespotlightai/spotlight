import { randomUUID } from 'node:crypto';

import type { ExportableResourceDto } from '@configuration/application/dto/exportable-configuration.dto';
import { PinnedTerraformProvider } from '@configuration/infrastructure/terraform/pinned-terraform-provider';
import { CONFIGURATION } from '@configuration/presentation/terraform/exportable-configuration.fake-spec';
import { workspaceTerraform } from '@configuration/presentation/terraform/terraform-configuration';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import { blockOf } from '@platform/hcl/hcl-block.fake-spec';
import {
  formattedByTerraform,
  TERRAFORM_INSTALLED,
} from '@platform/hcl/terraform-cli.fake-spec';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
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
import { bodyOf } from './support/body';
import { definitionOf } from './support/line-definition';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const VALUE = 'lin_api_exported_never_7c1f';

const POOL_TOKEN = `pool${randomUUID().replaceAll('-', '')}`;

const EGRESS_TOKEN = `egress${randomUUID().replaceAll('-', '')}`;

const PROVISION_SECRET = `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`;

const HOOK_SECRET = `whsec_${Buffer.from('h'.repeat(32)).toString('base64')}`;

const BUILT_IN = definitionOf(BUILT_IN_LINES[0]);

const PROMPTED = BUILT_IN.stations.find(
  (station) => station.prompt !== undefined,
);

const CLAIMS = ['The change touches only what the task requests.'];

const DELIVERY = {
  ...BUILT_IN,
  repositories: [
    { name: 'acme/api', image: 'ghcr.io/acme/api:main', setup: 'npm ci' },
  ],
  runners: ['build-1', 'vpc-internal'],
  stations: BUILT_IN.stations.map((station) =>
    station.key === PROMPTED?.key
      ? {
          ...station,
          harness: 'claude-code',
          profile: 'careful',
          skills: ['grafana'],
          tools: ['linear.comment'],
          judge: { claims: CLAIMS },
          alerts: [
            { measure: 'sent_back_rate', risesBy: 0.2, over: 20 },
            { measure: 'cost_per_run', above: 5, over: 10 },
            { measure: 'accepted_rate', fallsBy: 0.1, over: 20 },
            { measure: 'merged_rate', below: 0.4, over: 20 },
          ],
        }
      : station,
  ),
};

const GRAFANA = {
  key: 'grafana',
  files: {
    'SKILL.md':
      '---\nname: grafana\ndescription: Look up dashboards\n---\nSearch before you guess.\n',
    'queries/latency.promql': 'histogram_quantile(0.99, rate(x[5m]))',
  },
};

const LINEAR = {
  integration: 'linear',
  name: 'Linear',
  actions: {
    comment: {
      request: {
        method: 'POST',
        url: 'https://api.linear.app/graphql',
        headers: { 'Content-Type': 'application/json' },
        auth: { secrets: ['secret.LINEAR_API_KEY'] },
      },
    },
  },
  tools: {
    comment: {
      description: 'Comment on an issue.\nSay what you did.\n',
      action: 'comment',
    },
  },
};

const CAREFUL = {
  key: 'careful',
  permissions: { allow: ['read'], ask: [], deny: ['read(.env)'] },
  mcpServers: [
    {
      name: 'linear',
      command: 'npx',
      args: ['-y', 'linear-mcp'],
      env: { LINEAR_TEAM: 'core' },
    },
  ],
};

const AUDIT = {
  key: 'audit',
  on: 'tool.used',
  match: { tools: ['linear.comment'] },
  steps: [
    {
      name: 'record',
      request: {
        url: 'https://127.0.0.1/events',
        // oxlint-disable-next-line no-template-curly-in-string -- a hook expression
        body: { tool: '${{ event.tool }}' },
      },
    },
  ],
  signing: { secret: HOOK_SECRET, secretVersion: 1 },
};

interface Written {
  readonly path: string;
  readonly content: string;
}

interface Exported {
  readonly files: readonly Written[];
}

interface Created {
  readonly id: string;
}

describe('a workspace exported as Terraform (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  const made: Record<string, string> = {};

  const http = () => served(app);

  const as = (user: string) => ({
    get: (path: string) => http().get(path).set(TEST_USER_HEADER, user),
    put: (path: string, version: number, body: object) =>
      http()
        .put(path)
        .set(TEST_USER_HEADER, user)
        .set('If-Match', `"${version}"`)
        .send(body),
    post: (path: string, body: object) =>
      http()
        .post(path)
        .set(TEST_USER_HEADER, user)
        .set('Idempotency-Key', randomUUID())
        .send(body),
  });

  const exported = async (): Promise<readonly Written[]> => {
    const answered = await as(seat.owner).get(
      `/api/v1/resources/workspaces/${workspaceId}/export`,
    );

    expect(answered.status).toBe(200);

    return bodyOf<Exported>(answered).files;
  };

  const fileOf = (files: readonly Written[], path: string): string =>
    files.find((each) => each.path === path)?.content ?? '';

  const moduleOf = (files: readonly Written[]): string =>
    files
      .filter(
        (each) => each.path.endsWith('.tf') && each.path !== 'variables.tf',
      )
      .map((each) => each.content)
      .join('\n');

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `export-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, workspaceId);

    for (const [kind, collection, body] of [
      [
        'secret',
        `workspaces/${workspaceId}/secrets`,
        {
          name: 'LINEAR_API_KEY',
          bindings: [{ host: 'api.linear.app', prefix: 'Bearer ' }],
          valueWo: VALUE,
          valueWoVersion: 1,
        },
      ],
      [
        'runner-trust',
        `workspaces/${workspaceId}/runner-trusts`,
        {
          key: 'production',
          issuer: 'https://oidc.example.com/cluster',
          subject: 'system:serviceaccount:spotlight:runner',
        },
      ],
      [
        'runner-pool',
        `workspaces/${workspaceId}/runner-pools`,
        {
          key: 'ephemeral',
          labels: ['linux'],
          token: POOL_TOKEN,
          tokenVersion: 1,
        },
      ],
      [
        'workspace-runners',
        `workspaces/${workspaceId}/workspace-runners`,
        { trusts: ['production'], pools: ['ephemeral'] },
      ],
      ['skill', `teams/${workspaceId}/skills`, GRAFANA],
      ['integration', `teams/${workspaceId}/integrations`, LINEAR],
      ['hook', `teams/${workspaceId}/hooks`, AUDIT],
      ['harness-profile', `teams/${workspaceId}/harness-profiles`, CAREFUL],
      [
        'team-judge',
        `teams/${workspaceId}/team-judges`,
        {
          harness: 'claude-code',
          profile: CAREFUL.key,
          model: 'claude-opus-5-5',
          effort: 'high',
        },
      ],
      ['line', `teams/${workspaceId}/lines`, DELIVERY],
      [
        'agent',
        `teams/${workspaceId}/agents`,
        { key: 'juno', name: 'Juno', tools: ['linear'] },
      ],
    ] as const) {
      const created = await as(seat.owner).post(
        `/api/v1/resources/${collection}`,
        body,
      );

      if (created.status !== 201) {
        throw new Error(`${kind}: ${JSON.stringify(created.body)}`);
      }

      made[kind] = bodyOf<Created>(created).id;
    }
  });

  afterEach(async () => {
    await db
      .delete(schema.teamJudge)
      .where(eq(schema.teamJudge.teamId, workspaceId));
    await db.delete(schema.agent).where(eq(schema.agent.teamId, workspaceId));
    await db
      .delete(schema.hookDefinition)
      .where(eq(schema.hookDefinition.teamId, workspaceId));
    await db
      .delete(schema.integrationDefinition)
      .where(eq(schema.integrationDefinition.teamId, workspaceId));
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, workspaceId));
    await db
      .delete(schema.secretDataKey)
      .where(eq(schema.secretDataKey.workspaceId, workspaceId));
    await db
      .delete(schema.workspaceToken)
      .where(eq(schema.workspaceToken.workspaceId, workspaceId));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await db
      .delete(schema.idempotentCreate)
      .where(
        inArray(schema.idempotentCreate.scope, [
          `person:${seat.owner}`,
          `person:${seat.member}`,
        ]),
      );
    await deleteRunnersOf(db, workspaceId);
    await seat.unseat();
  });

  it('writes a file per concern, the variables and the files they read, importing everything the workspace has', async () => {
    const files = await exported();
    const main = moduleOf(files);
    const imports = fileOf(files, 'imports.tf');

    expect(files.map((each) => each.path)).toEqual(
      files.map((each) => each.path).sort(),
    );
    expect(files.map((each) => each.path)).toEqual(
      expect.arrayContaining([
        '.gitignore',
        'terraform.tf',
        'imports.tf',
        'workspace.tf',
        'secrets.tf',
        'runners.tf',
        'team-team.tf',
        'line-team-delivery.tf',
        'skills-team.tf',
        'integration-team-linear.tf',
        'hooks-team.tf',
        'profiles-team.tf',
        'variables.tf',
        'skills/team/grafana/SKILL.md',
        'skills/team/grafana/queries/latency.promql',
        ...DELIVERY.stations
          .filter((station) => station.prompt !== undefined)
          .map((station) => `prompts/team/delivery/${station.key}.md`),
      ]),
    );

    for (const [type, name, id] of [
      ['spotlight_workspace', workspaceId, workspaceId],
      ['spotlight_secret', 'linear_api_key', `${workspaceId}/LINEAR_API_KEY`],
      ['spotlight_runner_trust', 'production', `${workspaceId}/production`],
      ['spotlight_runner_pool', 'ephemeral', `${workspaceId}/ephemeral`],
      [
        'spotlight_workspace_runners',
        workspaceId,
        `${workspaceId}/${workspaceId}`,
      ],
      ['spotlight_team', 'team', `${workspaceId}/team`],
      ['spotlight_line', 'team_delivery', `${workspaceId}/team/delivery`],
      ['spotlight_skill', 'team_grafana', `${workspaceId}/team/grafana`],
      ['spotlight_integration', 'team_linear', `${workspaceId}/team/linear`],
      ['spotlight_hook', 'team_audit', `${workspaceId}/team/audit`],
      [
        'spotlight_harness_profile',
        'team_careful',
        `${workspaceId}/team/careful`,
      ],
    ]) {
      expect(imports).toContain(
        `import {\n  to = ${type}.${name}\n  id = "${id}"\n}\n`,
      );
      expect(main).toContain(`resource "${type}" "${name}" {\n`);
    }
  });

  it('refers to what each resource names, so a first apply creates them in order', async () => {
    const main = moduleOf(await exported());

    for (const reference of [
      `workspace_id = spotlight_workspace.${workspaceId}.id`,
      'team_id = spotlight_team.team.id',
      'skills    = [spotlight_skill.team_grafana.key]',
      // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
      'tools     = ["${spotlight_integration.team_linear.integration}.comment"]',
      'profile   = spotlight_harness_profile.team_careful.key',
      'runners = ["build-1", "vpc-internal"]',
      '  repository {\n    name  = "acme/api"\n    image = "ghcr.io/acme/api:main"\n    setup = "npm ci"\n  }\n',
      // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
      'secrets = ["secret.${spotlight_secret.linear_api_key.name}"]',
      'trusts       = [spotlight_runner_trust.production.key]',
      'pools        = [spotlight_runner_pool.ephemeral.key]',
    ]) {
      expect(main).toContain(reference);
    }
  });

  it('writes a hook referring to the integration whose tool it matches, its signing secret read from a variable', async () => {
    const files = await exported();

    expect(
      blockOf(moduleOf(files), 'resource "spotlight_hook" "team_audit"'),
    ).toBe(
      [
        'resource "spotlight_hook" "team_audit" {',
        '  team_id = spotlight_team.team.id',
        '  key     = "audit"',
        '  on      = "tool.used"',
        '  match = {',
        '    tools = [spotlight_integration.team_linear.tools["comment"]]',
        '  }',
        '  signing = {',
        '    secret_wo         = var.hook_team_audit_signing_secret',
        '    secret_wo_version = 1',
        '  }',
        '  steps = [',
        '    {',
        '      name = "record"',
        '      request = {',
        '        url = "https://127.0.0.1/events"',
        '        body = {',
        // oxlint-disable-next-line no-template-curly-in-string -- the HCL escape of a hook expression
        '          tool = "$${{ event.tool }}"',
        '        }',
        '      }',
        '    },',
        '  ]',
        '}',
      ].join('\n'),
    );
    expect(fileOf(files, 'variables.tf')).toContain(
      'variable "hook_team_audit_signing_secret" {',
    );

    for (const file of files) {
      expect(file.content).not.toContain(HOOK_SECRET);
    }
  });

  it('never writes a secret value or a pool token, requesting them as sensitive variables', async () => {
    const files = await exported();
    const main = moduleOf(files);
    const variables = fileOf(files, 'variables.tf');

    for (const file of files) {
      expect(file.content).not.toContain(VALUE);
      expect(file.content).not.toContain(POOL_TOKEN);
    }
    expect(main).toContain(
      '  value_wo         = var.secret_linear_api_key\n  value_wo_version = 1\n',
    );
    expect(variables).toContain(
      'variable "secret_linear_api_key" {\n  description = "The value of the secret LINEAR_API_KEY, which Spotlight stores and never returns"\n  type        = string\n  sensitive   = true\n}\n',
    );
    expect(
      blockOf(main, 'resource "spotlight_runner_pool" "ephemeral"'),
    ).toMatch(
      /\n {2}token +?= var\.runner_pool_ephemeral_token\n {2}token_version += 1\n/,
    );
    expect(variables).toContain('variable "runner_pool_ephemeral_token" {');
  });

  it('writes each secret’s value and value version only where Terraform sets the value, so adopting one plans no rotation', async () => {
    const unversioned = await as(seat.owner).post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      {
        name: 'SENTRY_TOKEN',
        bindings: [{ host: 'sentry.io', prefix: 'Bearer ' }],
      },
    );

    expect(unversioned.status).toBe(201);

    const main = moduleOf(await exported());

    for (const id of [made.secret, bodyOf<Created>(unversioned).id]) {
      const answered = bodyOf<{ name: string; valueWoVersion: number | null }>(
        await as(seat.owner).get(`/api/v1/resources/secrets/${id}`),
      );
      const block = blockOf(
        main,
        `resource "spotlight_secret" "${answered.name.toLowerCase()}"`,
      );

      expect(/\n {2}value_wo += var\.secret_/.test(block)).toBe(
        answered.valueWoVersion !== null,
      );
      expect(block.match(/value_wo_version += (\d+)/)?.[1] ?? null).toBe(
        answered.valueWoVersion === null
          ? null
          : String(answered.valueWoVersion),
      );
    }
  });

  it('writes a station’s judge with its claims inline, and its alerts in order', async () => {
    const main = moduleOf(await exported());

    expect(main).toContain(
      `    judge {\n      claims = [\n        "The change touches only what the task requests.",\n      ]\n    }\n\n    alert {\n      measure  = "sent_back_rate"\n      rises_by = 0.2\n      over     = 20\n    }\n\n    alert {\n      measure = "cost_per_run"\n      above   = 5\n      over    = 10\n    }\n\n    alert {\n      measure  = "accepted_rate"\n      falls_by = 0.1\n      over     = 20\n    }\n\n    alert {\n      measure = "merged_rate"\n      below   = 0.4\n      over    = 20\n    }\n  }\n`,
    );
  });

  it('keeps each prompt and skill file byte for byte, and writes no judge file', async () => {
    const files = await exported();

    expect(files.some((each) => each.path.startsWith('judges/'))).toBe(false);
    expect(fileOf(files, `prompts/team/delivery/${PROMPTED?.key}.md`)).toBe(
      PROMPTED?.prompt,
    );
    expect(fileOf(files, 'skills/team/grafana/SKILL.md')).toBe(
      GRAFANA.files['SKILL.md'],
    );
  });

  it('exports the same files again, even after each resource is written back as it reads', async () => {
    const before = await exported();

    for (const [collection, id] of [
      ['lines', made.line],
      ['skills', made.skill],
      ['integrations', made.integration],
    ]) {
      const read = bodyOf<{
        key: string;
        files: object;
        definition: object;
        version: number;
      }>(await as(seat.owner).get(`/api/v1/resources/${collection}/${id}`));
      const body =
        collection === 'skills'
          ? { key: read.key, files: read.files }
          : read.definition;
      const written = await as(seat.owner).put(
        `/api/v1/resources/${collection}/${id}`,
        read.version,
        body,
      );

      expect(written.status).toBe(200);
    }

    expect(await exported()).toEqual(before);
  });

  it('lets a token that may only read export the workspace', async () => {
    const issued = await as(seat.owner).post(
      `/api/v1/resources/workspaces/${workspaceId}/tokens`,
      { name: 'survey', scopes: ['read'] },
    );
    const answered = await http()
      .get(`/api/v1/resources/workspaces/${workspaceId}/export`)
      .set(
        'Authorization',
        `Bearer ${issued.headers['spotlight-workspace-token']}`,
      );

    expect(answered.status).toBe(200);
    expect(bodyOf<Exported>(answered).files).toEqual(await exported());
  });

  it('answers each kind of resource as HCL, after the import block that adopts it', async () => {
    for (const [collection, id, type] of [
      ['workspaces', workspaceId, 'spotlight_workspace'],
      ['teams', workspaceId, 'spotlight_team'],
      ['lines', made.line, 'spotlight_line'],
      ['skills', made.skill, 'spotlight_skill'],
      ['integrations', made.integration, 'spotlight_integration'],
      ['hooks', made.hook, 'spotlight_hook'],
      [
        'harness-profiles',
        made['harness-profile'],
        'spotlight_harness_profile',
      ],
      ['team-judges', made['team-judge'], 'spotlight_team_judge'],
      ['agents', made.agent, 'spotlight_agent'],
      ['secrets', made.secret, 'spotlight_secret'],
      ['runner-trusts', made['runner-trust'], 'spotlight_runner_trust'],
      ['runner-pools', made['runner-pool'], 'spotlight_runner_pool'],
      [
        'workspace-runners',
        made['workspace-runners'],
        'spotlight_workspace_runners',
      ],
    ]) {
      const answered = await as(seat.member).get(
        `/api/v1/resources/${collection}/${id}/hcl`,
      );

      expect(answered.status, `${collection} as HCL`).toBe(200);
      expect(bodyOf<{ hcl: string }>(answered).hcl).toMatch(
        new RegExp(
          `import {\\n  to = ${type}\\.[^\\n]+\\n[\\s\\S]*\\nresource "${type}" `,
        ),
      );
    }
  });

  it('answers a skill as HCL with the files it reads', async () => {
    const answered = await as(seat.member).get(
      `/api/v1/resources/skills/${made.skill}/hcl`,
    );

    expect(bodyOf<Exported>(answered).files.map((each) => each.path)).toEqual([
      'skills/team/grafana/SKILL.md',
      'skills/team/grafana/queries/latency.promql',
    ]);
  });

  it('shows nothing to someone outside the workspace', async () => {
    const stranger = randomUUID();

    expect(
      (
        await as(stranger).get(
          `/api/v1/resources/workspaces/${workspaceId}/export`,
        )
      ).status,
    ).toBe(404);
    expect(
      (await as(stranger).get(`/api/v1/resources/lines/${made.line}/hcl`))
        .status,
    ).toBe(404);
  });

  it('knows no collection it does not render', async () => {
    const answered = await as(seat.owner).get(
      `/api/v1/resources/tokens/${workspaceId}/hcl`,
    );

    expect(answered.status).toBe(404);
    expect(answered.headers['content-type']).toContain(
      'application/problem+json',
    );
  });

  it.skipIf(!TERRAFORM_INSTALLED)(
    'writes each .tf file already formatted as terraform fmt would',
    async () => {
      const files = await exported();

      for (const { content } of files.filter(({ path }) =>
        path.endsWith('.tf'),
      )) {
        expect(formattedByTerraform(content)).toBe(content);
      }
    },
  );
});

const resourceBodyOf = (
  resource: ExportableResourceDto,
  egresses: ReadonlyMap<string, string> = new Map(),
): object => {
  switch (resource.kind) {
    case 'workspace':
      return { slug: resource.slug, name: resource.name };
    case 'team':
      return { key: resource.key, name: resource.name };
    case 'secret':
      return {
        name: resource.name,
        bindings: resource.bindings,
        ...(resource.sandbox === null ? {} : { sandbox: resource.sandbox }),
        ...(resource.valueVersion !== null ? { valueWo: VALUE } : {}),
        ...(resource.valueVersion === null
          ? {}
          : { valueWoVersion: resource.valueVersion }),
      };
    case 'oidc-trust':
      return {
        key: resource.key,
        issuer: resource.issuer,
        audience: resource.audience,
        subject: resource.subject,
        claims: resource.claims,
        scopes: resource.scopes,
        lifetimeMinutes: resource.lifetimeMinutes,
        description: resource.description,
      };
    case 'runner-trust':
      return {
        key: resource.key,
        issuer: resource.issuer,
        subject: resource.subject,
        audience: resource.audience,
        labels: resource.labels,
        ...(resource.workingCopies
          ? { workingCopies: resource.workingCopies }
          : {}),
      };
    case 'runner-pool':
      return {
        key: resource.key,
        labels: resource.labels,
        ...(resource.maxRuns === null ? {} : { maxRuns: resource.maxRuns }),
        ...(resource.provision
          ? {
              provision: {
                url: resource.provision.url,
                secret: PROVISION_SECRET,
                secretVersion: resource.provision.secretVersion,
                ...(nonEmpty(resource.provision.egress)
                  ? {
                      egress:
                        egresses.get(resource.provision.egress) ??
                        resource.provision.egress,
                    }
                  : {}),
                ...(resource.provision.egressTraffic === 'bound'
                  ? { egressTraffic: 'bound' }
                  : {}),
              },
            }
          : { token: POOL_TOKEN, tokenVersion: resource.tokenVersion }),
        ...(resource.workingCopies
          ? { workingCopies: resource.workingCopies }
          : {}),
      };
    case 'egress':
      return {
        key: resource.key,
        url: resource.url,
        token: EGRESS_TOKEN,
        tokenVersion: resource.tokenVersion,
      };
    case 'workspace-runners':
      return { trusts: resource.trusts, pools: resource.pools };
    case 'line':
    case 'integration':
      return resource.definition;
    case 'skill':
      return { key: resource.key, files: resource.files };
    case 'hook':
      return {
        key: resource.key,
        on: resource.on,
        match: resource.match,
        ...(resource.when === null ? {} : { when: resource.when }),
        vars: resource.vars,
        steps: resource.steps,
        signing:
          resource.signing && 'secretVersion' in resource.signing
            ? {
                secret: HOOK_SECRET,
                secretVersion: resource.signing.secretVersion,
              }
            : resource.signing,
        ...(resource.failure === null ? {} : { failure: resource.failure }),
        ...(resource.timeoutSeconds === null
          ? {}
          : { timeoutSeconds: resource.timeoutSeconds }),
      };
    case 'harness-profile':
      return {
        key: resource.key,
        permissions: resource.permissions,
        mcpServers: resource.mcpServers,
        native: resource.native,
        secrets: resource.secrets,
        env: resource.env,
      };
    case 'agent': {
      const { id, version, teamId, managedBy, ...definition } = resource.agent;

      return definition;
    }
    case 'team-judge':
      return {
        harness: resource.harness,
        profile: resource.profile,
        model: resource.model,
        effort: resource.effort,
      };
    case 'memory-set':
      return {
        line: resource.line,
        station: resource.station,
        source: resource.source,
        files: resource.files,
      };
  }
};

const COLLECTIONS: Readonly<
  Record<Exclude<ExportableResourceDto['kind'], 'workspace'>, string>
> = {
  secret: 'secrets',
  'oidc-trust': 'oidc-trusts',
  'runner-trust': 'runner-trusts',
  egress: 'egresses',
  'runner-pool': 'runner-pools',
  'workspace-runners': 'workspace-runners',
  team: 'teams',
  skill: 'skills',
  integration: 'integrations',
  hook: 'hooks',
  'harness-profile': 'harness-profiles',
  'team-judge': 'team-judges',
  line: 'lines',
  'memory-set': 'memory-sets',
  agent: 'agents',
};

const CREATION_ORDER = Object.keys(COLLECTIONS);

describe('the configuration the export spec renders (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  const teams = new Map<string, string>();

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `fixture-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, workspaceId);
    teams.clear();
  });

  afterEach(async () => {
    const teamIds = [workspaceId, ...teams.values()];

    await db.delete(schema.agent).where(inArray(schema.agent.teamId, teamIds));

    await db
      .delete(schema.hookDefinition)
      .where(inArray(schema.hookDefinition.teamId, teamIds));
    await db
      .delete(schema.integrationDefinition)
      .where(inArray(schema.integrationDefinition.teamId, teamIds));
    await db.delete(schema.line).where(inArray(schema.line.teamId, teamIds));
    await db
      .delete(schema.skillDefinition)
      .where(inArray(schema.skillDefinition.teamId, teamIds));
    await db
      .delete(schema.harnessProfile)
      .where(inArray(schema.harnessProfile.teamId, teamIds));
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, workspaceId));
    await db
      .delete(schema.secretDataKey)
      .where(eq(schema.secretDataKey.workspaceId, workspaceId));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await db
      .delete(schema.idempotentCreate)
      .where(eq(schema.idempotentCreate.scope, `person:${seat.owner}`));
    await db
      .delete(schema.oidcTrust)
      .where(eq(schema.oidcTrust.workspaceId, workspaceId));
    await deleteRunnersOf(db, workspaceId);
    await seat.unseat();
  });

  it('is configuration the API accepts, and exports exactly as the spec renders it', async () => {
    const creating = CONFIGURATION.resources
      .filter(
        (each): each is Exclude<ExportableResourceDto, { kind: 'workspace' }> =>
          each.kind !== 'workspace',
      )
      .sort(
        (one, other) =>
          CREATION_ORDER.indexOf(one.kind) - CREATION_ORDER.indexOf(other.kind),
      );

    const egresses = new Map<string, string>();

    for (const each of creating) {
      const owner =
        each.ownedBy === 'team'
          ? `teams/${teams.get(each.teamKey)}`
          : `workspaces/${workspaceId}`;
      const created = await served(app)
        .post(`/api/v1/resources/${owner}/${COLLECTIONS[each.kind]}`)
        .set(TEST_USER_HEADER, seat.owner)
        .set('Idempotency-Key', randomUUID())
        .send(resourceBodyOf(each, egresses));

      expect(
        created.status,
        `${each.kind} ${each.address}: ${JSON.stringify(created.body)}`,
      ).toBe(201);

      if (each.kind === 'team') {
        teams.set(each.key, bodyOf<Created>(created).id);
      }

      if (each.kind === 'egress') {
        egresses.set(each.id, bodyOf<Created>(created).id);
      }
    }

    const exported = await served(app)
      .get(`/api/v1/resources/workspaces/${workspaceId}/export`)
      .set(TEST_USER_HEADER, seat.owner);

    expect(bodyOf<Exported>(exported).files).toEqual(
      workspaceTerraform({
        workspaceId,
        workspaceSlug: workspaceId,
        provider: {
          source: 'usespotlightai/spotlight',
          version: new PinnedTerraformProvider().version,
          url: publicUrlOf(app.get<Env>(ENV)),
        },
        resources: [
          ...CONFIGURATION.resources.map((each) => {
            if (each.kind === 'workspace') {
              return {
                ...each,
                id: workspaceId,
                address: workspaceId,
                slug: workspaceId,
                name: workspaceId,
              };
            }

            if (each.kind === 'workspace-runners') {
              return { ...each, address: workspaceId };
            }

            return each;
          }),
          {
            kind: 'team',
            ownedBy: 'workspace',
            id: workspaceId,
            address: 'team',
            key: 'team',
            name: workspaceId,
          },
        ],
      }),
    );
  });
});
