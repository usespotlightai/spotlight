import type {
  ExportableConfigurationDto,
  ExportableResourceDto,
} from '@configuration/application/dto/exportable-configuration.dto';
import {
  CONFIGURATION,
  resourceOf,
  WORKSPACE_ID,
} from '@configuration/presentation/terraform/exportable-configuration.fake-spec';
import {
  resourceHcl,
  workspaceTerraform,
} from '@configuration/presentation/terraform/terraform-configuration';
import { blockOf } from '@platform/hcl/hcl-block.fake-spec';
import {
  formattedByTerraform,
  TERRAFORM_INSTALLED,
} from '@platform/hcl/terraform-cli.fake-spec';
import { describe, expect, it } from 'vitest';

type ResourceOf<K extends ExportableResourceDto['kind']> = Extract<
  ExportableResourceDto,
  { kind: K }
>;

const fileOf = (
  configuration: ExportableConfigurationDto,
  path: string,
): string =>
  workspaceTerraform(configuration).find((each) => each.path === path)
    ?.content ?? '';

const mainOf = (configuration: ExportableConfigurationDto): string =>
  workspaceTerraform(configuration)
    .filter((each) => each.path.endsWith('.tf') && each.path !== 'variables.tf')
    .map((each) => each.content)
    .join('\n');

const LINE_RESOURCE = `resource "spotlight_line" "core_delivery" {
  team_id          = spotlight_team.core.id
  key              = "delivery"
  name             = "Delivery"
  role             = "delivery"
  runners          = ["build-1", "vpc-internal"]
  warm_sandboxes   = 2
  default_assignee = "ada@example.com"

  repository {
    name  = "acme/api"
    image = "ghcr.io/acme/api:main"
    setup = "npm ci"
  }

  station {
    key       = "backlog"
    name      = "Backlog"
    kind      = "backlog"
    color     = "#a3a8b0"
    diffs     = false
    decisions = false
    memories  = false
    tools     = []
    skills    = []
    passes_to = ["implementation"]
    ends      = false
  }

  station {
    key       = "implementation"
    name      = "Implementation"
    kind      = "work"
    color     = "#6d78d5"
    harness   = "claude-code"
    profile   = spotlight_harness_profile.core_careful.key
    prompt    = file("\${path.module}/prompts/core/delivery/implementation.md")
    check     = "npm test"
    runners   = ["gpu"]
    diffs     = true
    decisions = true
    memories  = false
    tools     = ["\${spotlight_integration.core_linear.integration}.comment", "github.comment", "catalog.web-search@1.1.0"]
    skills    = [spotlight_skill.core_grafana.key, "catalog.research@1.0.0"]
    passes_to = []
    ends      = true

    judge {
      claims = [
        "It changes only what the task requests.",
      ]
    }

    alert {
      measure  = "sent_back_rate"
      rises_by = 0.2
      over     = 20
    }

    alert {
      measure = "cost_per_run"
      above   = 5
      over    = 10
    }

    alert {
      measure  = "accepted_rate"
      falls_by = 0.1
      over     = 20
    }

    alert {
      measure = "merged_rate"
      below   = 0.4
      over    = 20
    }

    search {
      ceiling          = 20
      cooldown         = "12h"
      iterations       = 4
      objective        = "cost"
      requests_per_day = 5

      agent {
        harness = "claude-code"
        effort  = "high"
      }
    }
  }

  station {
    key       = "completed"
    name      = "Completed"
    kind      = "completed"
    color     = "#3fb950"
    diffs     = false
    decisions = false
    memories  = false
    tools     = []
    skills    = []
    passes_to = []
    ends      = false
  }

  reaction {
    happening = "github.checks.failed"
    from      = "implementation"
    to        = "implementation"
  }

  replay_check {
    max_regressions = 1
    ceiling         = 12.5
    currency        = "USD"
    min_gain        = 0.05
  }

  search {
    enabled          = true
    monthly_ceiling  = 100
    currency         = "USD"
    ceiling          = 10
    period           = "7d"
    on_alert         = false
    cooldown         = "3d"
    requests_per_day = 4
  }

  source {
    repository = "acme/platform"
    path       = "teams/core/delivery.tf"
  }
}
`;

describe('workspaceTerraform', () => {
  it('writes a file per concern, the imports, the variables and every file they read, ordered by path', () => {
    expect(workspaceTerraform(CONFIGURATION).map((each) => each.path)).toEqual([
      '.gitignore',
      'agents-core.tf',
      'agents/core/juno.md',
      'hooks-core.tf',
      'imports.tf',
      'integration-core-linear.tf',
      'line-core-delivery.tf',
      'line-core-review.tf',
      'memories-core.tf',
      'memory/core/ask-first.md',
      'memory/core/delivery/uploads-retry.md',
      'profiles-core.tf',
      'prompts/core/delivery/implementation.md',
      'runners.tf',
      'secrets.tf',
      'skills-core.tf',
      'skills/core/grafana/SKILL.md',
      'skills/core/grafana/queries/latency.promql',
      'team-3d.tf',
      'team-core.tf',
      'terraform.tf',
      'variables.tf',
      'workspace.tf',
    ]);
  });

  it('writes each resource in the file of its concern', () => {
    const headersIn = (path: string): string[] =>
      [...fileOf(CONFIGURATION, path).matchAll(/^resource (".+") {$/gm)].map(
        ([, header]) => header,
      );

    expect(headersIn('workspace.tf')).toEqual([
      '"spotlight_workspace" "acme"',
      '"spotlight_oidc_trust" "github-main"',
      '"spotlight_oidc_trust" "github-pull-requests"',
    ]);
    expect(headersIn('runners.tf')).toEqual([
      '"spotlight_runner_trust" "production-cluster"',
      '"spotlight_egress" "shared"',
      '"spotlight_runner_pool" "burst"',
      '"spotlight_runner_pool" "k8s-jobs"',
      '"spotlight_workspace_runners" "acme"',
    ]);
    expect(headersIn('line-core-delivery.tf')).toEqual([
      '"spotlight_line" "core_delivery"',
    ]);
    expect(headersIn('hooks-core.tf')).toEqual([
      '"spotlight_hook" "core_linear-comments"',
      '"spotlight_hook" "core_merged"',
    ]);
  });

  it('keeps state, local variable files and the provider cache out of git', () => {
    expect(fileOf(CONFIGURATION, '.gitignore')).toBe(
      '.terraform/\n*.tfstate\n*.tfstate.*\n*.tfvars\n',
    );
  });

  it('writes no variables.tf when nothing needs a value from outside', () => {
    const quiet: ExportableConfigurationDto = {
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.filter(
        (each) =>
          each.kind !== 'runner-pool' &&
          each.kind !== 'egress' &&
          each.kind !== 'secret' &&
          each.kind !== 'hook',
      ),
    };

    expect(workspaceTerraform(quiet).map((each) => each.path)).not.toContain(
      'variables.tf',
    );
  });

  it('requires the pinned Spotlight provider', () => {
    expect(fileOf(CONFIGURATION, 'terraform.tf')).toMatch(
      /^terraform {\n {2}required_providers {\n {4}spotlight = {\n {6}source {2}= "usespotlightai\/spotlight"\n {6}version = "0\.1\.0-rc\.11"\n/,
    );
  });

  it('names the Spotlight it was exported from, so it plans with no SPOTLIGHT_URL', () => {
    expect(fileOf(CONFIGURATION, 'terraform.tf')).toMatch(
      /\n}\n\nprovider "spotlight" {\n {2}url = "https:\/\/spotlight\.acme\.dev"\n}\n$/,
    );
  });

  it('imports the workspace by its slug and never creates one', () => {
    const main = mainOf(CONFIGURATION);

    expect(fileOf(CONFIGURATION, 'imports.tf')).toMatch(
      /^import {\n {2}to = spotlight_workspace\.acme\n {2}id = "acme"\n}\n/,
    );
    expect(fileOf(CONFIGURATION, 'workspace.tf')).toMatch(
      /^resource "spotlight_workspace" "acme" {\n {2}name = "Acme"\n {2}slug = "acme"\n}\n/,
    );
    expect(main.match(/resource "spotlight_workspace"/g)).toHaveLength(1);
    expect(main.match(/to = spotlight_workspace\./g)).toHaveLength(1);
  });

  it('writes the outbound hosts of a workspace that lists them', () => {
    const workspace = {
      ...resourceOf('workspace'),
      outboundHosts: ['api.example.com', '*.acme.io'],
    };

    expect(resourceHcl(CONFIGURATION, workspace).hcl).toContain(
      'resource "spotlight_workspace" "acme" {\n  name           = "Acme"\n  slug           = "acme"\n  outbound_hosts = ["api.example.com", "*.acme.io"]\n}\n',
    );
  });

  it('imports every other resource by its workspace id and address', () => {
    const main = mainOf(CONFIGURATION);
    const imports = fileOf(CONFIGURATION, 'imports.tf');

    for (const [type, name, address] of [
      ['spotlight_secret', 'linear_api_key', 'LINEAR_API_KEY'],
      ['spotlight_oidc_trust', 'github-main', 'github-main'],
      ['spotlight_runner_trust', 'production-cluster', 'production-cluster'],
      ['spotlight_egress', 'shared', 'shared'],
      ['spotlight_runner_pool', 'burst', 'burst'],
      ['spotlight_runner_pool', 'k8s-jobs', 'k8s-jobs'],
      ['spotlight_workspace_runners', 'acme', 'acme'],
      ['spotlight_team', 'core', 'core'],
      ['spotlight_line', 'core_delivery', 'core/delivery'],
      ['spotlight_line', 'core_review', 'core/review'],
      ['spotlight_skill', 'core_grafana', 'core/grafana'],
      ['spotlight_memories', 'core_team', 'core'],
      ['spotlight_memories', 'core_delivery', 'core/delivery'],
      [
        'spotlight_memories',
        'core_delivery_implementation',
        'core/delivery/implementation',
      ],
      ['spotlight_integration', 'core_linear', 'core/linear'],
      ['spotlight_hook', 'core_linear-comments', 'core/linear-comments'],
      ['spotlight_hook', 'core_merged', 'core/merged'],
      ['spotlight_harness_profile', 'core_careful', 'core/careful'],
    ]) {
      expect(imports).toContain(
        `import {\n  to = ${type}.${name}\n  id = "${WORKSPACE_ID}/${address}"\n}\n`,
      );
      expect(main).toContain(`resource "${type}" "${name}" {\n`);
    }
  });

  it('refers to the team and the workspace rather than naming their ids', () => {
    const main = mainOf(CONFIGURATION);

    expect(main).toContain(
      'resource "spotlight_team" "core" {\n  workspace_id = spotlight_workspace.acme.id\n  key          = "core"\n  name         = "Core"\n}\n',
    );
    expect(main).toContain(LINE_RESOURCE);
  });

  it('keeps each prompt in its own file byte for byte, read with file()', () => {
    expect(
      fileOf(CONFIGURATION, 'prompts/core/delivery/implementation.md'),
    ).toBe('Implement the task.\n\n');
  });

  it('writes a judge’s claims one to a line, its pass threshold and must-hold claims, with no judge file', () => {
    const line = resourceOf('line');
    const claimsOnly: ExportableConfigurationDto = {
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.map((each) =>
        each === line
          ? {
              ...line,
              definition: {
                ...line.definition,
                stations: line.definition.stations.map((station) =>
                  station.judge
                    ? {
                        ...station,
                        judge: {
                          claims: [
                            'It adds a test.',
                            'It touches only what the task names.',
                          ],
                          passThreshold: 0.5,
                          mustHold: ['It adds a test.'],
                        },
                      }
                    : station,
                ),
              },
            }
          : each,
      ),
    };

    const main = mainOf(claimsOnly);

    expect(main).toMatch(
      /judge \{\n\s+claims = \[\n\s+"It adds a test\.",\n\s+"It touches only what the task names\.",\n\s+\]\n\s+pass_threshold = 0\.5\n\s+must_hold = \[\n\s+"It adds a test\.",\n\s+\]\n\s+\}/,
    );
    expect(
      workspaceTerraform(claimsOnly).some((each) =>
        each.path.startsWith('judges/'),
      ),
    ).toBe(false);
  });

  it('keeps each skill file as it is, read with file()', () => {
    expect(mainOf(CONFIGURATION)).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
      '  files = {\n    "SKILL.md"               = file("${path.module}/skills/core/grafana/SKILL.md")\n    "queries/latency.promql" = file("${path.module}/skills/core/grafana/queries/latency.promql")\n  }\n',
    );
    expect(
      fileOf(CONFIGURATION, 'skills/core/grafana/queries/latency.promql'),
    ).toBe('histogram_quantile(0.99, rate(x[5m]))');
  });

  it('writes a memory set for the team, a line and a station, each file read with file()', () => {
    const main = mainOf(CONFIGURATION);

    expect(main).toContain(
      `resource "spotlight_memories" "core_team" {\n  team_id = spotlight_team.core.id\n  files = {\n    ask-first = file("\${path.module}/memory/core/ask-first.md")\n  }\n}\n`,
    );
    expect(main).toContain(
      `resource "spotlight_memories" "core_delivery" {\n  team_id = spotlight_team.core.id\n  line    = spotlight_line.core_delivery.key\n  source = {\n    repository = "acme/platform"\n    path       = "memory/delivery"\n  }\n  files = {\n    uploads-retry = file("\${path.module}/memory/core/delivery/uploads-retry.md")\n  }\n}\n`,
    );
    expect(main).toContain(
      'resource "spotlight_memories" "core_delivery_implementation" {\n  team_id = spotlight_team.core.id\n  line    = spotlight_line.core_delivery.key\n  station = "implementation"\n  files   = {}\n}\n',
    );
    expect(fileOf(CONFIGURATION, 'memory/core/delivery/uploads-retry.md')).toBe(
      '---\nrepository: acme/platform\npaths:\n  - src/uploads\n---\nRetry uploads once.\n',
    );
  });

  it('gives the memories of a line "team" another name than the memories of the team itself', () => {
    const own = resourceOf('memory-set', 'core');
    const ofLine = {
      ...own,
      id: 'memory_set_team',
      address: 'core/team',
      line: 'team',
    };
    const imports = fileOf(
      { ...CONFIGURATION, resources: [...CONFIGURATION.resources, ofLine] },
      'imports.tf',
    );

    expect(imports).toContain(
      `  to = spotlight_memories.core_team\n  id = "${WORKSPACE_ID}/core"\n`,
    );
    expect(imports).toContain(
      `  to = spotlight_memories.core__team\n  id = "${WORKSPACE_ID}/core/team"\n`,
    );
  });

  it('writes an integration as its definition, keeping its expressions from Terraform', () => {
    const main = mainOf(CONFIGURATION);

    expect(main).toContain(
      'resource "spotlight_integration" "core_linear" {\n  team_id = spotlight_team.core.id\n  definition = {\n    actions = {\n',
    );
    // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
    expect(main).toContain('query = "$${{ inputs.body }}"');
    expect(main).toContain(
      '        action      = "comment"\n        description = <<EOT\nComment on the issue.\nUse it to say what you did.\nEOT\n',
    );
  });

  it('refers to the secrets that an integration names, and leaves a secret it does not have as written', () => {
    const main = mainOf(CONFIGURATION);

    expect(main).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
      'secrets = ["secret.${spotlight_secret.linear_api_key.name}", "secret.ELSEWHERE"]',
    );
    expect(main).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
      'secret    = "secret.${spotlight_secret.linear_signing.name}"',
    );
  });

  it('writes a secret without its value, reading it from a sensitive variable', () => {
    expect(mainOf(CONFIGURATION)).toContain(
      [
        'resource "spotlight_secret" "linear_api_key" {',
        '  workspace_id = spotlight_workspace.acme.id',
        '  name         = "LINEAR_API_KEY"',
        '  bindings = [',
        '    {',
        '      host     = "api.linear.app"',
        '      location = "header"',
        '      name     = "authorization"',
        '      prefix   = "Bearer "',
        '    },',
        '  ]',
        '  value_wo         = var.secret_linear_api_key',
        '  value_wo_version = 3',
        '}',
      ].join('\n'),
    );
    expect(fileOf(CONFIGURATION, 'variables.tf')).toContain(
      [
        'variable "secret_linear_api_key" {',
        '  description = "The value of the secret LINEAR_API_KEY, which Spotlight stores and never returns"',
        '  type        = string',
        '  sensitive   = true',
        '}',
      ].join('\n'),
    );
  });

  it('writes no value for a secret whose value a person sets outside Terraform', () => {
    const block = blockOf(
      mainOf(CONFIGURATION),
      'resource "spotlight_secret" "sentry_token"',
    );

    expect(block).not.toContain('value_wo');
    expect(fileOf(CONFIGURATION, 'variables.tf')).not.toContain(
      'variable "secret_sentry_token" {',
    );
  });

  it('writes sandbox only for a secret that gives runs its value in their sandbox', () => {
    const main = mainOf(CONFIGURATION);

    expect(
      blockOf(main, 'resource "spotlight_secret" "linear_signing"'),
    ).toMatch(/\n {2}sandbox += "env"\n/);
    expect(
      blockOf(main, 'resource "spotlight_secret" "linear_api_key"'),
    ).not.toContain('sandbox');
  });

  it('writes exactly the value version each secret has, so importing it plans no rotation', () => {
    const main = mainOf(CONFIGURATION);

    for (const each of CONFIGURATION.resources) {
      if (each.kind !== 'secret') {
        continue;
      }

      const version = blockOf(
        main,
        `resource "spotlight_secret" "${each.name.toLowerCase()}"`,
      ).match(/\n {2}value_wo_version = (\d+)/)?.[1];

      expect(version === undefined ? null : Number(version)).toBe(
        each.valueVersion,
      );
    }
  });

  it('requests no value of a secret read from elsewhere', () => {
    expect(
      blockOf(
        mainOf(CONFIGURATION),
        'resource "spotlight_secret" "linear_signing"',
      ),
    ).not.toContain('value_wo');
    expect(fileOf(CONFIGURATION, 'variables.tf')).not.toContain(
      'secret_linear_signing',
    );
  });

  it('writes the runners a line and a station request as the labels they are, never as references', () => {
    const line = resourceHcl(
      CONFIGURATION,
      resourceOf('line', 'core/delivery'),
    ).hcl;

    expect(line).toContain(
      '  runners          = ["build-1", "vpc-internal"]\n',
    );
    expect(line).toContain('    runners   = ["gpu"]\n');
    expect(mainOf(CONFIGURATION)).not.toContain('spotlight_runner.');
    expect(fileOf(CONFIGURATION, 'variables.tf')).not.toMatch(
      /variable "runner_[^p]/,
    );
  });

  it('writes the warm sandboxes of a line only when it keeps any warm', () => {
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/delivery')).hcl,
    ).toContain('  warm_sandboxes   = 2\n');
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/review')).hcl,
    ).not.toContain('warm_sandboxes');
  });

  it('writes requests_per_day only where it is not the default 3, and a station’s 3 under a line that takes more', () => {
    const delivery = resourceOf('line', 'core/delivery');
    const exported = (line: number, station: number): string =>
      resourceHcl(CONFIGURATION, {
        ...delivery,
        definition: {
          ...delivery.definition,
          search: { ...delivery.definition.search, requestsPerDay: line },
          stations: delivery.definition.stations.map((each) =>
            each.search
              ? { ...each, search: { ...each.search, requestsPerDay: station } }
              : each,
          ),
        },
      }).hcl;

    expect(exported(3, 3)).not.toContain('requests_per_day');
    expect(exported(4, 5)).toMatch(/^ {4}requests_per_day = 4$/m);
    expect(exported(4, 5)).toMatch(/^ {6}requests_per_day = 5$/m);
    expect(exported(5, 3)).toMatch(/^ {6}requests_per_day = 3$/m);
  });

  it('writes where a line keeps its working copies only where it names a store', () => {
    const delivery = resourceOf('line', 'core/delivery');

    expect(
      resourceHcl(CONFIGURATION, {
        ...delivery,
        definition: {
          ...delivery.definition,
          workingCopies: { store: 'pando-eu' },
        },
      }).hcl,
    ).toContain('  working_copies = {\n    store = "pando-eu"\n  }\n');
    expect(resourceHcl(CONFIGURATION, delivery).hcl).not.toContain(
      'working_copies',
    );
  });

  it('writes catastrophe_margin only when it is not the default 0.25', () => {
    const delivery = resourceOf('line', 'core/delivery');
    const exported = (catastropheMargin: number): string =>
      resourceHcl(CONFIGURATION, {
        ...delivery,
        definition: {
          ...delivery.definition,
          search: { ...delivery.definition.search, catastropheMargin },
        },
      }).hcl;

    expect(exported(0.25)).not.toContain('catastrophe_margin');
    expect(exported(0.2)).toMatch(/^ {4}catastrophe_margin = 0\.2$/m);
  });

  it('writes keep only where the line or the station sets it', () => {
    const delivery = resourceOf('line', 'core/delivery');
    const { hcl } = resourceHcl(CONFIGURATION, {
      ...delivery,
      definition: {
        ...delivery.definition,
        search: { ...delivery.definition.search, keep: ['harness', 'model'] },
        stations: delivery.definition.stations.map((each) =>
          each.search
            ? { ...each, search: { ...each.search, keep: [] } }
            : each,
        ),
      },
    });

    expect(hcl).toMatch(/^ {4}keep += \["harness", "model"\]$/m);
    expect(hcl).toMatch(/^ {6}keep += \[\]$/m);
    expect(resourceHcl(CONFIGURATION, delivery).hcl).not.toMatch(/ keep +=/);
  });

  it('writes gate_tasks and gate_wait_days only when they are not the defaults 6 and 21', () => {
    const delivery = resourceOf('line', 'core/delivery');
    const exported = (gateTasks: number, gateWaitDays: number): string =>
      resourceHcl(CONFIGURATION, {
        ...delivery,
        definition: {
          ...delivery.definition,
          search: { ...delivery.definition.search, gateTasks, gateWaitDays },
        },
      }).hcl;

    expect(exported(6, 21)).not.toMatch(/gate_tasks|gate_wait_days/);
    expect(exported(8, 28)).toMatch(/^ {4}gate_tasks += 8$/m);
    expect(exported(8, 28)).toMatch(/^ {4}gate_wait_days += 28$/m);
  });

  it('writes the canary of a line and its month where the line sets them, so a canary that is off stays off', () => {
    const delivery = resourceOf('line', 'core/delivery');
    const exported = resourceHcl(CONFIGURATION, {
      ...delivery,
      definition: {
        ...delivery.definition,
        search: { ...delivery.definition.search, canaryMonthlyCeiling: 40 },
        maintenance: {
          enabled: true,
          maxOpen: 3,
          searchMaxOpen: 1,
          file: 'suggest',
          search: 'suggest',
          canary: {
            enabled: false,
            share: 0.3,
            window: '14d',
            margin: 0.05,
            harmMargin: 0.1,
            onPass: 'suggest',
          },
        },
      },
    }).hcl;

    expect(exported).toMatch(/^ {4}canary_monthly_ceiling = 40$/m);
    expect(blockOf(exported, '    canary')).toContain(
      [
        '      enabled     = false',
        '      share       = 0.3',
        '      window      = "14d"',
        '      margin      = 0.05',
        '      harm_margin = 0.1',
        '      on_pass     = "suggest"',
      ].join('\n'),
    );
  });

  it('writes the default assignee of a line only when it names one', () => {
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/delivery')).hcl,
    ).toContain('  default_assignee = "ada@example.com"\n');
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/review')).hcl,
    ).not.toContain('default_assignee');
  });

  it('writes an OIDC trust with its claims only when it names any', () => {
    const main = mainOf(CONFIGURATION);

    expect(main).toContain(
      [
        'resource "spotlight_oidc_trust" "github-main" {',
        '  workspace_id = spotlight_workspace.acme.id',
        '  key          = "github-main"',
        '  issuer       = "https://token.actions.githubusercontent.com"',
        '  audience     = "spotlight"',
        '  subject      = "repo:acme/platform:ref:refs/heads/main"',
        '  claims = {',
        '    repository = "acme/platform"',
        '  }',
        '  scopes           = ["configure", "secrets"]',
        '  lifetime_minutes = 15',
        '  description      = "Deploys the platform"',
        '}',
      ].join('\n'),
    );
    expect(main).toContain(
      [
        '  subject          = "repo:acme/platform:pull_request"',
        '  scopes           = ["plan"]',
        '  lifetime_minutes = 10',
        '}',
      ].join('\n'),
    );
  });

  it('writes a runner trust and refers to what the workspace declares', () => {
    const main = mainOf(CONFIGURATION);

    expect(main).toContain(
      'resource "spotlight_runner_trust" "production-cluster" {\n  workspace_id = spotlight_workspace.acme.id\n  key          = "production-cluster"\n',
    );
    expect(main).toContain(
      'resource "spotlight_workspace_runners" "acme" {\n  workspace_id = spotlight_workspace.acme.id\n  trusts       = [spotlight_runner_trust.production-cluster.key]\n',
    );
  });

  it('writes where work on no line keeps its working copies only where the workspace names a store', () => {
    const declared = resourceOf('workspace-runners');

    expect(
      resourceHcl(CONFIGURATION, {
        ...declared,
        workingCopies: { store: 'pando-eu' },
      }).hcl,
    ).toContain('  working_copies = {\n    store = "pando-eu"\n  }\n');
    expect(resourceHcl(CONFIGURATION, declared).hcl).not.toContain(
      'working_copies',
    );
  });

  it('writes a pool that pulls with its token read from an optional sensitive variable, and where its hosts keep working copies', () => {
    expect(mainOf(CONFIGURATION)).toContain(
      [
        'resource "spotlight_runner_pool" "burst" {',
        '  workspace_id  = spotlight_workspace.acme.id',
        '  key           = "burst"',
        '  labels        = ["gpu"]',
        '  max_runs      = 4',
        '  token         = var.runner_pool_burst_token',
        '  token_version = 2',
        '  working_copies = {',
        '    store = "s3://acme/working-copies"',
        '    base  = "base-v1"',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(fileOf(CONFIGURATION, 'variables.tf')).toContain(
      'variable "runner_pool_burst_token" {\n  description = "The token the runner pool burst claims with; left null, Spotlight issues one when it creates the pool"\n  type        = string\n  sensitive   = true\n  default     = null\n}\n',
    );
  });

  it('writes a pool that is pushed to with where it is called and its signing secret read from a variable', () => {
    const pool = blockOf(
      mainOf(CONFIGURATION),
      'resource "spotlight_runner_pool" "k8s-jobs"',
    );

    expect(pool).toBe(
      [
        'resource "spotlight_runner_pool" "k8s-jobs" {',
        '  workspace_id = spotlight_workspace.acme.id',
        '  key          = "k8s-jobs"',
        '  labels       = []',
        '  provision = {',
        '    url            = "https://provisioner.acme.dev/runs"',
        '    secret         = var.runner_pool_k8s-jobs_provision_secret',
        '    secret_version = 1',
        '    egress         = spotlight_egress.shared.id',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(fileOf(CONFIGURATION, 'variables.tf')).toContain(
      'variable "runner_pool_k8s-jobs_provision_secret" {\n  description = "The secret the runner pool k8s-jobs signs its provision calls with, as whsec_ and base64 bytes"\n  type        = string\n  sensitive   = true\n}\n',
    );
    expect(fileOf(CONFIGURATION, 'variables.tf')).not.toContain(
      'runner_pool_k8s-jobs_token',
    );
  });

  it('writes an egress with its token read from an optional sensitive variable', () => {
    expect(
      blockOf(mainOf(CONFIGURATION), 'resource "spotlight_egress" "shared"'),
    ).toBe(
      [
        'resource "spotlight_egress" "shared" {',
        '  workspace_id  = spotlight_workspace.acme.id',
        '  key           = "shared"',
        '  url           = "https://egress.acme.dev"',
        '  token         = var.egress_shared_token',
        '  token_version = 2',
        '}',
      ].join('\n'),
    );
    expect(fileOf(CONFIGURATION, 'variables.tf')).toContain(
      'variable "egress_shared_token" {\n  description = "The token the egress shared calls Spotlight with; left null, Spotlight issues one when it creates the egress"\n  type        = string\n  sensitive   = true\n  default     = null\n}\n',
    );
  });

  it('writes the platform egress a pool names as spotlight, and an egress it does not have as its id', () => {
    const naming = (egress: string): ExportableConfigurationDto => ({
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.map((each) =>
        each.kind === 'runner-pool' && each.provision
          ? { ...each, provision: { ...each.provision, egress } }
          : each,
      ),
    });

    expect(
      blockOf(
        mainOf(naming('spotlight')),
        'resource "spotlight_runner_pool" "k8s-jobs"',
      ),
    ).toContain('    egress         = "spotlight"\n');
    expect(
      blockOf(
        mainOf(naming('egress_elsewhere')),
        'resource "spotlight_runner_pool" "k8s-jobs"',
      ),
    ).toContain('    egress         = "egress_elsewhere"\n');
  });

  it('writes egress_traffic only when a pool sends only bound traffic through its egress', () => {
    const sending = (
      egressTraffic: 'all' | 'bound',
    ): ExportableConfigurationDto => ({
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.map((each) =>
        each.kind === 'runner-pool' && each.provision
          ? { ...each, provision: { ...each.provision, egressTraffic } }
          : each,
      ),
    });

    expect(
      blockOf(
        mainOf(sending('bound')),
        'resource "spotlight_runner_pool" "k8s-jobs"',
      ),
    ).toContain('    egress_traffic = "bound"\n');
    expect(
      blockOf(
        mainOf(sending('all')),
        'resource "spotlight_runner_pool" "k8s-jobs"',
      ),
    ).not.toContain('egress_traffic');
  });

  it('writes no limit, token version or secret version a pool does not have', () => {
    const configuration: ExportableConfigurationDto = {
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.map((each) =>
        each.kind === 'runner-pool'
          ? {
              ...each,
              maxRuns: null,
              tokenVersion: null,
              provision: each.provision
                ? { ...each.provision, secretVersion: null, egress: null }
                : null,
            }
          : each,
      ),
    };
    const main = mainOf(configuration);

    expect(
      blockOf(main, 'resource "spotlight_runner_pool" "burst"'),
    ).not.toMatch(/max_runs|token_version/);
    expect(
      blockOf(main, 'resource "spotlight_runner_pool" "k8s-jobs"'),
    ).not.toMatch(/secret_version|egress/);
  });

  it('refers to the pools the workspace declares, and leaves a pool it does not have as written', () => {
    expect(
      blockOf(
        mainOf(CONFIGURATION),
        'resource "spotlight_workspace_runners" "acme"',
      ),
    ).toContain(
      '  pools        = [spotlight_runner_pool.burst.key, spotlight_runner_pool.k8s-jobs.key, "deleted"]\n',
    );
  });

  it('writes a harness profile as its settings, its MCP servers’ env as it is but for the secrets it uses, which refer to them', () => {
    expect(mainOf(CONFIGURATION)).toContain(
      [
        'resource "spotlight_harness_profile" "core_careful" {',
        '  team_id = spotlight_team.core.id',
        '  key     = "careful"',
        '  permissions = {',
        '    allow = ["read", "execute(npm test *)"]',
        '    ask   = []',
        '    deny  = ["read(.env)"]',
        '  }',
        '  mcp_servers = [',
        '    {',
        '      args    = ["-y", "linear-mcp"]',
        '      command = "npx"',
        '      env = {',
        // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
        '        LINEAR_API_KEY   = "secret.${spotlight_secret.linear_signing.name}"',
        '        LINEAR_WORKSPACE = "acme"',
        '        LOG_LEVEL        = "debug"',
        '      }',
        '      name = "linear"',
        '    },',
        '  ]',
        '  native = {',
        '    claude-code = {',
        '      includeCoAuthoredBy = false',
        '    }',
        '  }',
        '  secrets = [spotlight_secret.linear_signing.name]',
        '  env = {',
        '    LINEAR_SIGNING_KEY = spotlight_secret.linear_signing.name',
        '  }',
        '}',
      ].join('\n'),
    );
  });

  it('writes the review policy of the line whose role reviews pull requests', () => {
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/review')).hcl,
    ).toContain(
      [
        '  reviews {',
        '    start   = "opened"',
        '    mention = "@spotlight"',
        '    label   = "spotlight"',
        '',
        '    skip {',
        '      spotlight = true',
        '      drafts    = true',
        '      authors   = ["dependabot[bot]", "renovate[bot]"]',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(LINE_RESOURCE).not.toContain('reviews');
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/review')).hcl,
    ).not.toContain('replay_check');
    expect(
      resourceHcl(CONFIGURATION, resourceOf('line', 'core/review')).hcl,
    ).not.toContain('source {');
  });

  it('writes a hook with its match, condition, vars, signing and steps, keeping its expressions from Terraform', () => {
    expect(
      blockOf(
        mainOf(CONFIGURATION),
        'resource "spotlight_hook" "core_linear-comments"',
      ),
    ).toBe(
      [
        'resource "spotlight_hook" "core_linear-comments" {',
        '  team_id = spotlight_team.core.id',
        '  key     = "linear-comments"',
        '  on      = "tool.using"',
        '  match = {',
        '    tools    = [spotlight_integration.core_linear.tools["comment"]]',
        '    stations = ["implementation"]',
        '  }',
        '  when = "event.inputs.body != \'\'"',
        '  vars = {',
        '    channel = "C024BE91L"',
        '  }',
        '  signing = {',
        '    secret_wo         = var.hook_core_linear-comments_signing_secret',
        '    secret_wo_version = 2',
        '  }',
        '  failure         = "block"',
        '  timeout_seconds = 20',
        '  steps = [',
        '    {',

        '      name = "notify"',
        '      call = spotlight_integration.core_linear.tools["comment"]',
        '      with = {',
        // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
        '        body = "Agent commented: $${{ event.inputs.body }}"',
        '      }',
        '    },',
        '    {',

        '      name = "audit"',
        '      request = {',
        '        url = "https://audit.acme.dev/events"',
        '        headers = {',
        '          x-team = "core"',
        '        }',
        '        body = {',
        // oxlint-disable-next-line no-template-curly-in-string -- HCL interpolation, written literally
        '          tool = "$${{ event.tool }}"',
        '        }',
        '        from    = "network"',
        '        runners = ["vpc-internal"]',
        '      }',
        '    },',
        '  ]',
        '}',
      ].join('\n'),
    );
  });

  it('writes no match, condition, vars, signing, failure or timeout the hook was not written with', () => {
    expect(
      blockOf(mainOf(CONFIGURATION), 'resource "spotlight_hook" "core_merged"'),
    ).toBe(
      [
        'resource "spotlight_hook" "core_merged" {',
        '  team_id = spotlight_team.core.id',
        '  key     = "merged"',
        '  on      = "pull-request.merged"',
        '  steps = [',
        '    {',

        '      name = "tell"',
        '      call = spotlight_integration.core_linear.tools["comment"]',
        '      with = {',
        '        body = "A pull request merged"',
        '      }',
        '    },',
        '  ]',
        '}',
      ].join('\n'),
    );
  });

  it('writes a failure and timeout the hook was written with, even where they say what it would do anyway', () => {
    const hook: ResourceOf<'hook'> = {
      ...resourceOf('hook', 'core/merged'),
      failure: 'continue',
      timeoutSeconds: 10,
    };

    expect(resourceHcl(CONFIGURATION, hook).hcl).toContain(
      ['  failure         = "continue"', '  timeout_seconds = 10'].join('\n'),
    );
  });

  it('writes the brief of a hook, keeping its expressions for Spotlight', () => {
    const hook: ResourceOf<'hook'> = {
      ...resourceOf('hook', 'core/merged'),
      on: 'run.starting',
      // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
      brief: 'The failing test is ${{ step.tell.output.test }}',
    };

    expect(resourceHcl(CONFIGURATION, hook).hcl).toContain(
      // oxlint-disable-next-line no-template-curly-in-string -- how Terraform escapes a hook expression
      '  brief = "The failing test is $${{ step.tell.output.test }}"',
    );
  });

  it('writes the from of a hook request whenever it was written, even as the default', () => {
    const hook: ResourceOf<'hook'> = {
      ...resourceOf('hook', 'core/merged'),
      steps: [
        {
          name: 'review',
          request: {
            url: 'https://dba.acme.dev/review',
            headers: {},
            body: undefined,
            from: 'spotlight',
            runners: [],
          },
        },
      ],
    };

    expect(resourceHcl(CONFIGURATION, hook).hcl).toContain(
      [
        '        url  = "https://dba.acme.dev/review"',
        '        from = "spotlight"',
      ].join('\n'),
    );
  });

  it('writes a hook signed with OIDC by its audience, and a request by its url alone when it has only defaults', () => {
    const hook: ResourceOf<'hook'> = {
      ...resourceOf('hook', 'core/merged'),
      steps: [
        {
          name: 'review',
          request: {
            url: 'https://dba.acme.dev/review',
            headers: {},
            body: undefined,
            from: null,
            runners: [],
          },
        },
        { name: 'tell', call: 'linear.comment', with: {} },
      ],
      signing: { oidc: { audience: 'https://dba.acme.dev' } },
    };
    const { hcl } = resourceHcl(CONFIGURATION, hook);

    expect(hcl).toContain(
      [
        '  signing = {',
        '    oidc = {',
        '      audience = "https://dba.acme.dev"',
        '    }',
        '  }',
        '  steps = [',
        '    {',

        '      name = "review"',
        '      request = {',
        '        url = "https://dba.acme.dev/review"',
        '      }',
        '    },',
        '    {',

        '      name = "tell"',
        '      call = spotlight_integration.core_linear.tools["comment"]',
        '    },',
        '  ]',
        '}',
      ].join('\n'),
    );
    expect(hcl).not.toContain('variable');
  });

  it('reads the secret a hook signs with from a sensitive variable, and requests none of a hook that does not sign', () => {
    const variables = fileOf(CONFIGURATION, 'variables.tf');

    expect(variables).toContain(
      'variable "hook_core_linear-comments_signing_secret" {\n  description = "The secret the hook core/linear-comments signs its requests with, as whsec_ and base64 bytes"\n  type        = string\n  sensitive   = true\n}\n',
    );
    expect(variables).not.toContain('hook_core_merged');
  });

  it('writes the tools a hook matches and calls as written when no integration exported beside it offers them', () => {
    const configuration: ExportableConfigurationDto = {
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.filter(
        (each) => each.kind !== 'integration',
      ),
    };
    const { hcl } = resourceHcl(
      configuration,
      resourceOf('hook', 'core/linear-comments'),
    );

    expect(hcl).toContain('    tools    = ["linear.comment"]\n');
    expect(hcl).toContain('    call = "linear.comment"\n');
  });

  it('names a resource whose key starts with a digit so Terraform accepts it', () => {
    expect(mainOf(CONFIGURATION)).toContain(
      'resource "spotlight_team" "_3d" {',
    );
  });

  it('imports what the workspace has first, then each team in key order with what it has', () => {
    const imports = fileOf(CONFIGURATION, 'imports.tf');
    const at = (to: string): number => imports.indexOf(`to = ${to}\n`);
    const headers = [
      'spotlight_workspace.acme',
      'spotlight_secret.linear_api_key',
      'spotlight_secret.linear_signing',
      'spotlight_secret.sentry_token',
      'spotlight_oidc_trust.github-main',
      'spotlight_oidc_trust.github-pull-requests',
      'spotlight_runner_trust.production-cluster',
      'spotlight_egress.shared',
      'spotlight_runner_pool.burst',
      'spotlight_runner_pool.k8s-jobs',
      'spotlight_workspace_runners.acme',
      'spotlight_team._3d',
      'spotlight_team.core',
      'spotlight_line.core_delivery',
      'spotlight_line.core_review',
      'spotlight_skill.core_grafana',
      'spotlight_integration.core_linear',
      'spotlight_hook.core_linear-comments',
      'spotlight_hook.core_merged',
      'spotlight_harness_profile.core_careful',
    ];

    expect(headers.map(at).every((each) => each >= 0)).toBe(true);
    expect([...headers].sort((one, other) => at(one) - at(other))).toEqual(
      headers,
    );
  });

  it('writes the same files however the resources were ordered', () => {
    const reversed: ExportableConfigurationDto = {
      ...CONFIGURATION,
      resources: [...CONFIGURATION.resources].reverse(),
    };

    expect(workspaceTerraform(reversed)).toEqual(
      workspaceTerraform(CONFIGURATION),
    );
  });

  it('writes the same files however the definitions were ordered', () => {
    const reordered: ExportableConfigurationDto = {
      ...CONFIGURATION,
      resources: CONFIGURATION.resources.map((each) =>
        each.kind === 'integration'
          ? {
              ...each,
              definition: Object.fromEntries(
                Object.entries(each.definition).reverse(),
              ),
            }
          : each,
      ),
    };

    expect(workspaceTerraform(reordered)).toEqual(
      workspaceTerraform(CONFIGURATION),
    );
  });
});

describe('resourceHcl', () => {
  it('writes one resource after the import block that imports it, referring to the other resources of the module', () => {
    expect(resourceHcl(CONFIGURATION, resourceOf('line')).hcl).toBe(
      `import {\n  to = spotlight_line.core_delivery\n  id = "${WORKSPACE_ID}/core/delivery"\n}\n\n${LINE_RESOURCE}`,
    );
  });

  it('hands over only the files that resource reads', () => {
    expect(resourceHcl(CONFIGURATION, resourceOf('line')).files).toEqual([
      {
        path: 'prompts/core/delivery/implementation.md',
        content: 'Implement the task.\n\n',
      },
    ]);
  });

  it('writes an agent with what it may use, its routines and its prompt in a file', () => {
    const { hcl, files } = resourceHcl(CONFIGURATION, resourceOf('agent'));

    expect(files).toEqual([
      {
        path: 'agents/core/juno.md',
        content: 'Ask before you change the CI setup.\n',
      },
    ]);
    expect(hcl).toMatchInlineSnapshot(`
      "import {
        to = spotlight_agent.core_juno
        id = "5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57/core/juno"
      }

      resource "spotlight_agent" "core_juno" {
        team_id         = spotlight_team.core.id
        key             = "juno"
        name            = "Juno"
        role            = "Fixes flaky tests"
        prompt          = file("\${path.module}/agents/core/juno.md")
        harness         = "claude-code"
        effort          = "high"
        repositories    = ["acme/api"]
        tools           = [spotlight_integration.core_linear.integration, "\${spotlight_integration.core_linear.integration}.comment", "sentry"]
        monthly_ceiling = 50

        avatar {
          shape = "clover"
          color = "teal"
        }

        tasks {
          lines    = [spotlight_line.core_delivery.key]
          file     = "propose"
          max_open = 3
        }

        routine {
          key         = "morning"
          cron        = "0 9 * * 1-5"
          timezone    = "Europe/Luxembourg"
          instruction = "Report the flaky tests of yesterday."
        }

        routine {
          key = "red-main"
          on  = "github.checks.failed"
          match = {
            branch = "main"
          }
          instruction = "Find the change that broke it."
        }
      }
      "
    `);
  });

  it('writes a pool after the variable its token is read from', () => {
    expect(
      resourceHcl(CONFIGURATION, resourceOf('runner-pool', 'burst')).hcl,
    ).toMatch(
      /^variable "runner_pool_burst_token" {\n[\s\S]*\n}\n\nimport {\n {2}to = spotlight_runner_pool\.burst\n/,
    );
  });

  it('writes a hook after the variable its signing secret is read from', () => {
    expect(
      resourceHcl(CONFIGURATION, resourceOf('hook', 'core/linear-comments'))
        .hcl,
    ).toMatch(
      /^variable "hook_core_linear-comments_signing_secret" {\n[\s\S]*\n}\n\nimport {\n {2}to = spotlight_hook\.core_linear-comments\n/,
    );
  });

  it('writes a secret after the variable its value is read from', () => {
    expect(resourceHcl(CONFIGURATION, resourceOf('secret')).hcl).toMatch(
      /^variable "secret_linear_api_key" {\n[\s\S]*\n}\n\nimport {\n {2}to = spotlight_secret\.linear_api_key\n/,
    );
  });
});

describe.skipIf(!TERRAFORM_INSTALLED)('checked by terraform', () => {
  it.each(
    workspaceTerraform(CONFIGURATION)
      .map((each) => each.path)
      .filter((path) => path.endsWith('.tf')),
  )('writes %s already formatted as terraform fmt would', (path) => {
    expect(formattedByTerraform(fileOf(CONFIGURATION, path))).toBe(
      fileOf(CONFIGURATION, path),
    );
  });

  it('writes each resource already formatted as terraform fmt would', () => {
    for (const each of CONFIGURATION.resources) {
      const { hcl } = resourceHcl(CONFIGURATION, each);

      expect(formattedByTerraform(hcl)).toBe(hcl);
    }
  });
});
