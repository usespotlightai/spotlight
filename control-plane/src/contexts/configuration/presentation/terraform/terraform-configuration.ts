import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';
import {
  terraformMemoriesNameOf,
  terraformNameOf as nameOf,
} from '@configuration/application/contracts/terraform-names.contract';
import type {
  ExportableConfigurationDto,
  ExportableProviderDto,
  ExportableResourceDto,
  ExportableWorkingCopies,
} from '@configuration/application/dto/exportable-configuration.dto';
import type { SecretReferenceAt } from '@configuration/application/dto/secret-reference-at.dto';
import type {
  HookConfigMatch,
  HookConfigStep,
} from '@configuration/application/ports/hook-configs.port';
import {
  agentPromptFileOf,
  IMPORTS_FILE,
  stationFileOf,
  TERRAFORM_FILE,
  TERRAFORM_PROVIDER,
  terraformAttributeOf,
  terraformFileOf,
  terraformTypeOf,
  VARIABLES_FILE,
} from '@configuration/application/rendering/terraform-layout';
import {
  LINE_DEFINITION_SEARCH_DEFAULTS,
  type LineDefinitionAlert,
  type LineDefinitionCanary,
  type LineDefinitionJudge,
  type LineDefinitionReaction,
  type LineDefinitionMaintenance,
  type LineDefinitionReplayCheck,
  type LineDefinitionRepository,
  type LineDefinitionReviews,
  type LineDefinitionSearch,
  type LineDefinitionSource,
  type LineDefinitionStation,
  type LineDefinitionStationSearch,
  stationSearchDefaultsOf,
} from '@lines/application/contracts/line-definition.contract';
import {
  attribute,
  block,
  type HclBlock,
  HclExpression,
  type HclItem,
  HclLines,
  type HclValue,
} from '@platform/hcl/hcl';
import { formatHcl } from '@platform/hcl/hcl.format';
import {
  inCodePointOrder,
  inCodePointOrderOf,
} from '@platform/ordering/code-point-order';
import { PLATFORM_EGRESS } from '@runners/application/ports/runner-configuration.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ALL_CLAIMS } from '@shared-kernel/domain/value-objects/claim-share';
import {
  FieldPath,
  type FieldSegment,
} from '@shared-kernel/domain/value-objects/field-path.vo';
import { isToolName } from '@shared-kernel/domain/value-objects/identifier-shapes';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

export interface TerraformFile {
  readonly path: string;
  readonly content: string;
}

export interface ResourceHcl {
  readonly hcl: string;
  readonly files: readonly TerraformFile[];
}

interface Rendered {
  readonly file: string;
  readonly variables: readonly HclBlock[];
  readonly imports: readonly HclBlock[];
  readonly blocks: readonly HclBlock[];
  readonly files: readonly TerraformFile[];
}

type ResourceOf<K extends ExportableResourceDto['kind']> = Extract<
  ExportableResourceDto,
  { kind: K }
>;

interface ModuleIndex {
  readonly workspaceSlug: string;
  readonly lines: ReadonlySet<string>;
  readonly skills: ReadonlySet<string>;
  readonly profiles: ReadonlySet<string>;
  readonly integrations: ReadonlySet<string>;
  readonly trusts: ReadonlySet<string>;
  readonly pools: ReadonlySet<string>;
  readonly egresses: ReadonlyMap<string, string>;
  readonly secrets: ReadonlySet<string>;
}

/** The pinned provider has no requests_per_day, so the export writes it only where leaving it out would give the station another value. */
const REQUESTS_PER_DAY = LINE_DEFINITION_SEARCH_DEFAULTS.requestsPerDay;

/** Nor catastrophe_margin, so the export writes it only when it is not the default. */
const CATASTROPHE_MARGIN = LINE_DEFINITION_SEARCH_DEFAULTS.catastropheMargin;

/** Nor gate_tasks or gate_wait_days. */
const GATE_TASKS = LINE_DEFINITION_SEARCH_DEFAULTS.gateTasks;

const GATE_WAIT_DAYS = LINE_DEFINITION_SEARCH_DEFAULTS.gateWaitDays;

const GITIGNORE = {
  path: '.gitignore',
  content: '.terraform/\n*.tfstate\n*.tfstate.*\n*.tfvars\n',
};

const HOOK_MATCHES: readonly (keyof HookConfigMatch)[] = [
  'tools',
  'lines',
  'stations',
  'repositories',
  'paths',
];

const byPath = inCodePointOrderOf((file: TerraformFile) => file.path);

const PLACE: Readonly<Record<ExportableResourceDto['kind'], number>> = {
  workspace: 0,
  secret: 1,
  'oidc-trust': 2,
  'runner-trust': 3,
  egress: 4,
  'runner-pool': 5,
  'workspace-runners': 6,
  team: 7,
  line: 8,
  skill: 9,
  'memory-set': 10,
  integration: 11,
  hook: 12,
  'harness-profile': 13,
  'team-judge': 14,
  agent: 15,
};

const teamOf = (resource: ExportableResourceDto): string => {
  if (resource.kind === 'team') {
    return resource.key;
  }

  return resource.kind !== 'workspace' && resource.ownedBy === 'team'
    ? resource.teamKey
    : '';
};

const inModuleOrder = (
  one: ExportableResourceDto,
  other: ExportableResourceDto,
): number =>
  inCodePointOrder(teamOf(one), teamOf(other)) ||
  PLACE[one.kind] - PLACE[other.kind] ||
  inCodePointOrder(one.address, other.address);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hclOf = (value: unknown): HclValue => {
  if (value instanceof HclExpression) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(hclOf);
  }

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort(inCodePointOrder)
        .map((key) => [key, hclOf(value[key])]),
    );
  }

  return typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
    ? value
    : null;
};

const typeOf = (kind: ExportableResourceDto['kind']): string =>
  terraformTypeOf(kind);

const referenceTo = (
  kind: ExportableResourceDto['kind'],
  name: string,
  field: string,
): HclExpression => HclExpression.traversal(typeOf(kind), name, field);

const inTeam = (teamKey: string, key: string): string =>
  JSON.stringify([teamKey, key]);

const secretNameOf = (name: string): string => nameOf(name.toLowerCase());

const moduleIndexOf = (
  configuration: ExportableConfigurationDto,
): ModuleIndex => {
  const of = <K extends ExportableResourceDto['kind']>(
    kind: K,
    key: (resource: ResourceOf<K>) => string,
  ): ReadonlySet<string> =>
    new Set(
      configuration.resources
        .filter((each): each is ResourceOf<K> => each.kind === kind)
        .map(key),
    );

  return {
    workspaceSlug: configuration.workspaceSlug,
    lines: of('line', (each) => inTeam(each.teamKey, each.key)),
    skills: of('skill', (each) => inTeam(each.teamKey, each.key)),
    profiles: of('harness-profile', (each) => inTeam(each.teamKey, each.key)),
    integrations: of('integration', (each) =>
      inTeam(each.teamKey, each.integration),
    ),
    trusts: of('runner-trust', (each) => each.key),
    pools: of('runner-pool', (each) => each.key),
    egresses: new Map(
      configuration.resources
        .filter((each): each is ResourceOf<'egress'> => each.kind === 'egress')
        .map((each) => [each.id, each.key]),
    ),
    secrets: of('secret', (each) => each.name),
  };
};

const secretNameIn = (
  moduleIndex: ModuleIndex,
  name: string,
): HclExpression | null =>
  moduleIndex.secrets.has(name)
    ? referenceTo('secret', secretNameOf(name), 'name')
    : null;

const References = (moduleIndex: ModuleIndex) => ({
  owner(resource: ExportableResourceDto): HclItem[] {
    if (resource.kind === 'workspace') {
      return [];
    }

    return resource.ownedBy === 'team'
      ? [
          attribute(
            'team_id',
            referenceTo('team', nameOf(resource.teamKey), 'id'),
          ),
        ]
      : [
          attribute(
            'workspace_id',
            referenceTo('workspace', nameOf(moduleIndex.workspaceSlug), 'id'),
          ),
        ];
  },

  line(teamKey: string, key: string): HclValue {
    return moduleIndex.lines.has(inTeam(teamKey, key))
      ? referenceTo('line', nameOf(teamKey, key), 'key')
      : key;
  },

  skill(teamKey: string, key: string): HclValue {
    return moduleIndex.skills.has(inTeam(teamKey, key))
      ? referenceTo('skill', nameOf(teamKey, key), 'key')
      : key;
  },

  profile(teamKey: string, key: string): HclValue {
    return moduleIndex.profiles.has(inTeam(teamKey, key))
      ? referenceTo('harness-profile', nameOf(teamKey, key), 'key')
      : key;
  },

  tool(teamKey: string, tool: string): HclValue {
    const named = isToolName(tool) ? Tool.of(tool) : null;
    const integration = named?.integration;

    return named &&
      nonEmpty(integration) &&
      moduleIndex.integrations.has(inTeam(teamKey, integration))
      ? HclExpression.template(
          referenceTo(
            'integration',
            nameOf(teamKey, integration),
            'integration',
          ),
          `.${named.name}`,
        )
      : tool;
  },

  granted(teamKey: string, tool: string): HclValue {
    return moduleIndex.integrations.has(inTeam(teamKey, tool))
      ? referenceTo('integration', nameOf(teamKey, tool), 'integration')
      : this.tool(teamKey, tool);
  },

  toolIndex(teamKey: string, tool: string): HclValue {
    const named = isToolName(tool) ? Tool.of(tool) : null;
    const integration = named?.integration;

    return named &&
      nonEmpty(integration) &&
      moduleIndex.integrations.has(inTeam(teamKey, integration))
      ? HclExpression.indexed(
          referenceTo('integration', nameOf(teamKey, integration), 'tools'),
          named.name,
        )
      : tool;
  },

  trust(key: string): HclValue {
    return moduleIndex.trusts.has(key)
      ? referenceTo('runner-trust', nameOf(key), 'key')
      : key;
  },

  pool(key: string): HclValue {
    return moduleIndex.pools.has(key)
      ? referenceTo('runner-pool', nameOf(key), 'key')
      : key;
  },

  egress(named: string): HclValue {
    const key = moduleIndex.egresses.get(named);

    return named !== PLATFORM_EGRESS && key !== undefined
      ? referenceTo('egress', nameOf(key), 'id')
      : named;
  },

  secretName(name: string): HclExpression | null {
    return secretNameIn(moduleIndex, name);
  },

  secret(name: string): HclExpression | null {
    const named = secretNameIn(moduleIndex, name);

    return named
      ? HclExpression.template(SecretName.REFERENCE_PREFIX, named)
      : null;
  },
});

type Referring = ReturnType<typeof References>;

const importIdOf = (
  resource: ExportableResourceDto,
  workspaceId: string,
): string =>
  resource.kind === 'workspace'
    ? resource.address
    : `${workspaceId}/${resource.address}`;

const withImportBlock = (
  resource: ExportableResourceDto,
  name: string,
  importedAs: string,
  body: readonly HclItem[],
  more: Partial<Pick<Rendered, 'variables' | 'files'>> = {},
): Rendered => ({
  file: terraformFileOf(resource),
  variables: more.variables ?? [],
  imports: [
    block(
      'import',
      [],
      [
        attribute('to', HclExpression.traversal(typeOf(resource.kind), name)),
        attribute('id', importedAs),
      ],
    ),
  ],
  blocks: [block('resource', [typeOf(resource.kind), name], body)],
  files: more.files ?? [],
});

const variable = (
  name: string,
  description: string,
  optional: boolean,
): HclBlock =>
  block(
    'variable',
    [name],
    [
      attribute('description', description),
      attribute('type', HclExpression.traversal('string')),
      attribute('sensitive', true),
      ...(optional ? [attribute('default', null)] : []),
    ],
  );

const present = (
  name: string,
  value: HclValue | undefined,
): readonly HclItem[] => (value === undefined ? [] : [attribute(name, value)]);

const line = (
  resource: ResourceOf<'line'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const files: TerraformFile[] = [];
  const { definition } = resource;

  const judge = (set: LineDefinitionJudge): HclBlock =>
    block(
      'judge',
      [],
      [
        attribute('claims', HclLines.of(set.claims)),
        ...present(
          terraformAttributeOf('passThreshold'),
          set.passThreshold === ALL_CLAIMS ? undefined : set.passThreshold,
        ),
        ...(set.mustHold && set.mustHold.length > 0
          ? [
              attribute(
                terraformAttributeOf('mustHold'),
                HclLines.of(set.mustHold),
              ),
            ]
          : []),
      ],
    );

  const alert = (set: LineDefinitionAlert): HclBlock =>
    block(
      'alert',
      [],
      [
        attribute('measure', set.measure),
        ...present('rises_by', set.risesBy),
        ...present('above', set.above),
        ...present('falls_by', set.fallsBy),
        ...present('below', set.below),
        attribute('over', set.over),
      ],
    );

  const inherited = stationSearchDefaultsOf(definition.search);

  const stationSearch = (set: LineDefinitionStationSearch): HclBlock =>
    block(
      'search',
      [],
      [
        ...present('enabled', set.enabled),
        ...present('ceiling', set.ceiling),
        ...present('period', set.period),
        ...present('on_alert', set.onAlert),
        ...present('cooldown', set.cooldown),
        ...present('iterations', set.iterations),
        ...present('repeats', set.repeats),
        ...present('objective', set.objective),
        ...present(
          'requests_per_day',
          set.requestsPerDay === REQUESTS_PER_DAY &&
            inherited.requestsPerDay === REQUESTS_PER_DAY
            ? undefined
            : set.requestsPerDay,
        ),
        ...present('keep', set.keep),
        ...(set.agent
          ? [
              block(
                'agent',
                [],
                [
                  attribute('harness', set.agent.harness),
                  ...present('model', set.agent.model),
                  ...present('effort', set.agent.effort),
                ],
              ),
            ]
          : []),
      ],
    );

  const station = (each: LineDefinitionStation): HclBlock => {
    const path = stationFileOf(resource.teamKey, resource.key, each.key);

    if (each.prompt !== undefined) {
      files.push({ path, content: each.prompt });
    }

    return block(
      'station',
      [],
      [
        attribute('key', each.key),
        attribute('name', each.name),
        attribute('kind', each.kind),
        ...present('color', each.color),
        ...present('description', each.description),
        ...present('harness', each.harness),
        ...present('model', each.model),
        ...present('effort', each.effort),
        ...present(
          'profile',
          each.profile === undefined
            ? undefined
            : refer.profile(resource.teamKey, each.profile),
        ),
        ...present(
          'prompt',
          each.prompt === undefined
            ? undefined
            : HclExpression.moduleFile(path),
        ),
        ...present('check', each.check),
        ...present('runners', each.runners),
        ...present('diffs', each.diffs),
        ...present('decisions', each.decisions),
        ...present('memories', each.memories),
        attribute(
          'tools',
          each.tools.map((tool) => refer.tool(resource.teamKey, tool)),
        ),
        attribute(
          'skills',
          each.skills.map((skill) => refer.skill(resource.teamKey, skill)),
        ),
        attribute(terraformAttributeOf('passesTo'), each.passesTo),
        attribute('ends', each.ends),
        ...(each.judge ? [judge(each.judge)] : []),
        ...each.alerts.map(alert),
        ...(each.search ? [stationSearch(each.search)] : []),
      ],
    );
  };

  const repository = (each: LineDefinitionRepository): HclBlock =>
    block(
      'repository',
      [],
      [
        attribute('name', each.name),
        ...present('image', each.image),
        ...present('setup', each.setup),
      ],
    );

  const reaction = (each: LineDefinitionReaction): HclBlock =>
    block(
      'reaction',
      [],
      [
        attribute('happening', each.happening),
        ...present('from', each.from),
        attribute('to', each.to),
      ],
    );

  const reviews = (policy: LineDefinitionReviews): HclBlock =>
    block(
      'reviews',
      [],
      [
        ...present('start', policy.start),
        ...present('mention', policy.mention),
        ...present('label', policy.label),
        block(
          'skip',
          [],
          [
            ...present('spotlight', policy.skip.spotlight),
            ...present('drafts', policy.skip.drafts),
            ...present('authors', policy.skip.authors),
          ],
        ),
      ],
    );

  const replayCheck = (policy: LineDefinitionReplayCheck): HclBlock =>
    block(
      'replay_check',
      [],
      [
        ...present('max_regressions', policy.maxRegressions),
        ...present('ceiling', policy.ceiling),
        attribute('currency', policy.currency),
        attribute('min_gain', policy.minGain),
      ],
    );

  const canary = (policy: LineDefinitionCanary): HclBlock =>
    block(
      'canary',
      [],
      [
        ...present('enabled', policy.enabled),
        ...present('share', policy.share),
        ...present('window', policy.window),
        ...present('margin', policy.margin),
        ...present('harm_margin', policy.harmMargin),
        ...present('on_pass', policy.onPass),
      ],
    );

  const maintenance = (policy: LineDefinitionMaintenance): HclBlock =>
    block(
      'maintenance',
      [],
      [
        attribute('enabled', policy.enabled),
        ...present('station', policy.station),
        attribute('max_open', policy.maxOpen),
        attribute('search_max_open', policy.searchMaxOpen),
        attribute('file', policy.file),
        attribute('search', policy.search),
        ...(policy.canary ? [canary(policy.canary)] : []),
      ],
    );

  const search = (policy: LineDefinitionSearch): HclBlock =>
    block(
      'search',
      [],
      [
        ...present('enabled', policy.enabled),
        ...present('monthly_ceiling', policy.monthlyCeiling),
        ...present('canary_monthly_ceiling', policy.canaryMonthlyCeiling),
        ...present('currency', policy.currency),
        ...present('ceiling', policy.ceiling),
        ...present('period', policy.period),
        ...present('on_alert', policy.onAlert),
        ...present('cooldown', policy.cooldown),
        ...present(
          'requests_per_day',
          policy.requestsPerDay === REQUESTS_PER_DAY
            ? undefined
            : policy.requestsPerDay,
        ),
        ...present(
          'catastrophe_margin',
          policy.catastropheMargin === CATASTROPHE_MARGIN
            ? undefined
            : policy.catastropheMargin,
        ),
        ...present(
          'gate_tasks',
          policy.gateTasks === GATE_TASKS ? undefined : policy.gateTasks,
        ),
        ...present(
          'gate_wait_days',
          policy.gateWaitDays === GATE_WAIT_DAYS
            ? undefined
            : policy.gateWaitDays,
        ),
        ...present('keep', policy.keep),
      ],
    );

  const source = (from: LineDefinitionSource): HclBlock =>
    block(
      'source',
      [],
      [attribute('repository', from.repository), attribute('path', from.path)],
    );

  return withImportBlock(
    resource,
    nameOf(resource.teamKey, resource.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', definition.key),
      attribute('name', definition.name),
      ...present('role', definition.role),
      ...present('runners', definition.runners),
      ...(definition.workingCopies
        ? [
            attribute('working_copies', {
              store: definition.workingCopies.store,
            }),
          ]
        : []),
      ...present(
        'warm_sandboxes',
        definition.warmSandboxes === 0 ? undefined : definition.warmSandboxes,
      ),
      ...present('default_assignee', definition.defaultAssignee),
      ...present('default_agent', definition.defaultAgent),
      ...definition.repositories.map(repository),
      ...definition.stations.map(station),
      ...definition.reactions.map(reaction),
      ...(definition.reviews ? [reviews(definition.reviews)] : []),
      ...(definition.replayCheck ? [replayCheck(definition.replayCheck)] : []),
      ...(definition.search ? [search(definition.search)] : []),
      ...(definition.maintenance ? [maintenance(definition.maintenance)] : []),
      ...(definition.source ? [source(definition.source)] : []),
    ],
    { files },
  );
};

const skill = (
  resource: ResourceOf<'skill'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const files = Object.entries(resource.files)
    .sort(inCodePointOrderOf(([within]: [string, string]) => within))
    .map(([within, content]) => ({
      within,
      path: `skills/${resource.teamKey}/${resource.key}/${within}`,
      content,
    }));

  return withImportBlock(
    resource,
    nameOf(resource.teamKey, resource.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', resource.key),
      attribute(
        'files',
        Object.fromEntries(
          files.map((each) => [
            each.within,
            HclExpression.moduleFile(each.path),
          ]),
        ),
      ),
    ],
    { files: files.map(({ path, content }) => ({ path, content })) },
  );
};

const memorySet = (
  resource: ResourceOf<'memory-set'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const scope = [resource.line, resource.station].filter(
    (each): each is string => each !== null,
  );
  const files = Object.entries(resource.files)
    .sort(inCodePointOrderOf(([name]: [string, string]) => name))
    .map(([name, content]) => ({
      name,
      path: ['memory', resource.teamKey, ...scope, `${name}.md`].join('/'),
      content,
    }));
  const { line, station, source } = resource;

  return withImportBlock(
    resource,
    terraformMemoriesNameOf(resource.teamKey, line, station),
    importedAs,
    [
      ...refer.owner(resource),
      ...(line === null
        ? []
        : [attribute('line', refer.line(resource.teamKey, line))]),
      ...(station === null ? [] : [attribute('station', station)]),
      ...(source
        ? [
            attribute('source', {
              repository: source.repository,
              path: source.path,
            }),
          ]
        : []),
      attribute(
        'files',
        Object.fromEntries(
          files.map((each) => [each.name, HclExpression.moduleFile(each.path)]),
        ),
      ),
    ],
    { files: files.map(({ path, content }) => ({ path, content })) },
  );
};

const replacedAt = (
  value: unknown,
  path: readonly FieldSegment[],
  by: HclExpression,
): unknown => {
  const step = firstOf(path);
  const rest = path.slice(1);

  if (step === undefined) {
    return by;
  }

  if (Array.isArray(value) && typeof step === 'number') {
    return (value as unknown[]).map((each, at) =>
      at === step ? replacedAt(each, rest, by) : each,
    );
  }

  return isRecord(value) && typeof step === 'string' && step in value
    ? { ...value, [step]: replacedAt(value[step], rest, by) }
    : value;
};

const withSecretReferences = (
  definition: unknown,
  references: readonly SecretReferenceAt[],
  refer: Referring,
): unknown =>
  references.reduce<unknown>((written, each) => {
    const reference = refer.secret(each.name);

    return reference
      ? replacedAt(written, each.path.segments, reference)
      : written;
  }, definition);

const referencesUnder = (
  references: readonly SecretReferenceAt[],
  field: string,
): readonly SecretReferenceAt[] =>
  references
    .filter((each) => each.path.segments[0] === field)
    .map((each) => ({
      ...each,
      path: FieldPath.of(each.path.segments.slice(1)),
    }));

const integration = (
  resource: ResourceOf<'integration'>,
  importedAs: string,
  refer: Referring,
): Rendered =>
  withImportBlock(
    resource,
    nameOf(resource.teamKey, resource.integration),
    importedAs,
    [
      ...refer.owner(resource),
      attribute(
        'definition',
        hclOf(
          withSecretReferences(
            resource.definition,
            resource.secretReferences,
            refer,
          ),
        ),
      ),
    ],
  );

const profile = (
  resource: ResourceOf<'harness-profile'>,
  importedAs: string,
  refer: Referring,
): Rendered =>
  withImportBlock(
    resource,
    nameOf(resource.teamKey, resource.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', resource.key),
      attribute('permissions', hclOf(resource.permissions)),
      attribute(
        'mcp_servers',
        hclOf(
          withSecretReferences(
            resource.mcpServers,
            referencesUnder(resource.secretReferences, 'mcpServers'),
            refer,
          ),
        ),
      ),
      attribute('native', hclOf(resource.native)),
      ...(resource.secrets.length > 0
        ? [
            attribute(
              'secrets',
              hclOf(
                resource.secrets.map((name) => refer.secretName(name) ?? name),
              ),
            ),
          ]
        : []),
      ...(Object.keys(resource.env).length > 0
        ? [
            attribute(
              'env',
              hclOf(
                Object.fromEntries(
                  Object.entries(resource.env).map(([variable, name]) => [
                    variable,
                    refer.secretName(name) ?? name,
                  ]),
                ),
              ),
            ),
          ]
        : []),
    ],
  );

const hookMatch = (
  resource: ResourceOf<'hook'>,
  refer: Referring,
): HclItem[] => {
  const matched = HOOK_MATCHES.filter(
    (each) => resource.match[each].length > 0,
  );

  return matched.length === 0
    ? []
    : [
        attribute(
          'match',
          Object.fromEntries(
            matched.map((each) => [
              each,
              each === 'tools'
                ? resource.match.tools.map((tool) =>
                    refer.toolIndex(resource.teamKey, tool),
                  )
                : [...resource.match[each]],
            ]),
          ),
        ),
      ];
};

const hookStep = (
  teamKey: string,
  step: HookConfigStep,
  refer: Referring,
): HclValue => {
  if ('call' in step) {
    return {
      name: step.name,
      call: refer.toolIndex(teamKey, step.call),
      ...(Object.keys(step.with).length === 0
        ? {}
        : { with: hclOf(step.with) }),
    };
  }

  const { request } = step;

  return {
    name: step.name,
    request: {
      url: request.url,
      ...(Object.keys(request.headers).length === 0
        ? {}
        : { headers: hclOf(request.headers) }),
      ...(request.body === undefined ? {} : { body: hclOf(request.body) }),
      ...(request.from === null ? {} : { from: request.from }),
      ...(request.runners.length === 0 ? {} : { runners: request.runners }),
    },
  };
};

const hook = (
  resource: ResourceOf<'hook'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const secret = `hook_${resource.teamKey}_${resource.key}_signing_secret`;
  const { signing } = resource;
  const signed = signing !== null && 'secretVersion' in signing;

  return withImportBlock(
    resource,
    nameOf(resource.teamKey, resource.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', resource.key),
      attribute('on', resource.on),
      ...hookMatch(resource, refer),
      ...(resource.when === null ? [] : [attribute('when', resource.when)]),
      ...(Object.keys(resource.vars).length === 0
        ? []
        : [attribute('vars', hclOf(resource.vars))]),
      ...(signing === null
        ? []
        : [
            attribute(
              'signing',
              'secretVersion' in signing
                ? {
                    secret_wo: HclExpression.traversal('var', secret),
                    secret_wo_version: signing.secretVersion,
                  }
                : { oidc: { audience: signing.oidc.audience } },
            ),
          ]),
      ...(resource.failure === null
        ? []
        : [attribute('failure', resource.failure)]),
      ...(resource.timeoutSeconds === null
        ? []
        : [attribute('timeout_seconds', resource.timeoutSeconds)]),
      attribute(
        'steps',
        resource.steps.map((each) => hookStep(resource.teamKey, each, refer)),
      ),
      ...(resource.brief === null ? [] : [attribute('brief', resource.brief)]),
    ],
    {
      variables: signed
        ? [
            variable(
              secret,
              `The secret the hook ${resource.address} signs its requests with, as whsec_ and base64 bytes`,
              false,
            ),
          ]
        : [],
    },
  );
};

const presentUnlessNull = (name: string, value: HclValue): readonly HclItem[] =>
  value === null ? [] : [attribute(name, value)];

const agentRoutine = (routine: AgentRecord['routines'][number]): HclBlock =>
  block(
    'routine',
    [],
    [
      attribute('key', routine.key),
      ...presentUnlessNull('cron', routine.cron),
      ...presentUnlessNull('timezone', routine.timezone),
      ...presentUnlessNull('on', routine.on),
      ...(Object.keys(routine.match).length === 0
        ? []
        : [attribute('match', hclOf(routine.match))]),
      attribute('instruction', routine.instruction),
    ],
  );

const agent = (
  resource: ResourceOf<'agent'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const { teamKey, agent: record } = resource;
  const path = agentPromptFileOf(teamKey, record.key);
  const prompted = record.prompt !== '';

  return withImportBlock(
    resource,
    nameOf(teamKey, record.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', record.key),
      attribute('name', record.name),
      ...(record.role === '' ? [] : [attribute('role', record.role)]),
      ...(prompted
        ? [attribute('prompt', HclExpression.moduleFile(path))]
        : []),
      ...presentUnlessNull('harness', record.harness),
      ...presentUnlessNull('model', record.model),
      ...presentUnlessNull('effort', record.effort),
      ...(record.repositories === null
        ? []
        : [attribute('repositories', [...record.repositories])]),
      ...(record.tools.length === 0
        ? []
        : [
            attribute(
              'tools',
              record.tools.map((each) => refer.granted(teamKey, each)),
            ),
          ]),
      attribute('monthly_ceiling', record.monthlyCeiling),
      block(
        'avatar',
        [],
        [
          attribute('shape', record.avatar.shape),
          attribute('color', record.avatar.color),
        ],
      ),
      block(
        'tasks',
        [],
        [
          attribute(
            'lines',
            record.tasks.lines.map((each) => refer.line(teamKey, each)),
          ),
          attribute('file', record.tasks.file),
          attribute('max_open', record.tasks.maxOpen),
        ],
      ),
      ...record.routines.map(agentRoutine),
    ],
    { files: prompted ? [{ path, content: record.prompt }] : [] },
  );
};

const secret = (
  resource: ResourceOf<'secret'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const name = secretNameOf(resource.name);
  const value = `secret_${resource.name.toLowerCase()}`;

  return withImportBlock(
    resource,
    name,
    importedAs,
    [
      ...refer.owner(resource),
      attribute('name', resource.name),
      attribute('bindings', hclOf(resource.bindings)),
      ...(resource.sandbox === null
        ? []
        : [attribute('sandbox', resource.sandbox)]),
      ...(resource.valueVersion === null
        ? []
        : [
            attribute('value_wo', HclExpression.traversal('var', value)),
            attribute('value_wo_version', resource.valueVersion),
          ]),
    ],
    {
      variables:
        resource.valueVersion !== null
          ? [
              variable(
                value,
                `The value of the secret ${resource.name}, which Spotlight stores and never returns`,
                false,
              ),
            ]
          : [],
    },
  );
};

const workingCopiesAttribute = (
  store: ExportableWorkingCopies | null,
): ReturnType<typeof attribute>[] =>
  store
    ? [
        attribute('working_copies', {
          store: store.store,
          ...(store.base === null ? {} : { base: store.base }),
        }),
      ]
    : [];

const pool = (
  resource: ResourceOf<'runner-pool'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const token = `runner_pool_${resource.key}_token`;
  const secret = `runner_pool_${resource.key}_provision_secret`;
  const { provision } = resource;

  return withImportBlock(
    resource,
    nameOf(resource.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', resource.key),
      attribute('labels', [...resource.labels]),
      ...(resource.maxRuns === null
        ? []
        : [attribute('max_runs', resource.maxRuns)]),
      ...(provision
        ? [
            attribute('provision', {
              url: provision.url,
              secret: HclExpression.traversal('var', secret),
              ...(provision.secretVersion === null
                ? {}
                : { secret_version: provision.secretVersion }),
              ...(provision.egress === null
                ? {}
                : { egress: refer.egress(provision.egress) }),
              ...(provision.egressTraffic === 'bound'
                ? { egress_traffic: 'bound' }
                : {}),
            }),
          ]
        : [
            attribute('token', HclExpression.traversal('var', token)),
            ...(resource.tokenVersion === null
              ? []
              : [attribute('token_version', resource.tokenVersion)]),
          ]),
      ...workingCopiesAttribute(resource.workingCopies),
    ],
    {
      variables: [
        provision
          ? variable(
              secret,
              `The secret the runner pool ${resource.key} signs its provision calls with, as whsec_ and base64 bytes`,
              false,
            )
          : variable(
              token,
              `The token the runner pool ${resource.key} claims with; left null, Spotlight issues one when it creates the pool`,
              true,
            ),
      ],
    },
  );
};

const egress = (
  resource: ResourceOf<'egress'>,
  importedAs: string,
  refer: Referring,
): Rendered => {
  const token = `egress_${resource.key}_token`;

  return withImportBlock(
    resource,
    nameOf(resource.key),
    importedAs,
    [
      ...refer.owner(resource),
      attribute('key', resource.key),
      attribute('url', resource.url),
      attribute('token', HclExpression.traversal('var', token)),
      ...(resource.tokenVersion === null
        ? []
        : [attribute('token_version', resource.tokenVersion)]),
    ],
    {
      variables: [
        variable(
          token,
          `The token the egress ${resource.key} calls Spotlight with; left null, Spotlight issues one when it creates the egress`,
          true,
        ),
      ],
    },
  );
};

const rendered = (
  resource: ExportableResourceDto,
  configuration: ExportableConfigurationDto,
  refer: Referring,
): Rendered => {
  const importedAs = importIdOf(resource, configuration.workspaceId);

  switch (resource.kind) {
    case 'workspace':
      return withImportBlock(resource, nameOf(resource.slug), importedAs, [
        attribute('name', resource.name),
        attribute('slug', resource.slug),
        ...(resource.outboundHosts.length === 0
          ? []
          : [attribute('outbound_hosts', [...resource.outboundHosts])]),
      ]);
    case 'team':
      return withImportBlock(resource, nameOf(resource.key), importedAs, [
        ...refer.owner(resource),
        attribute('key', resource.key),
        attribute('name', resource.name),
      ]);
    case 'secret':
      return secret(resource, importedAs, refer);
    case 'oidc-trust':
      return withImportBlock(resource, nameOf(resource.key), importedAs, [
        ...refer.owner(resource),
        attribute('key', resource.key),
        attribute('issuer', resource.issuer),
        attribute('audience', resource.audience),
        attribute('subject', resource.subject),
        ...(Object.keys(resource.claims).length === 0
          ? []
          : [attribute('claims', { ...resource.claims })]),
        attribute('scopes', [...resource.scopes]),
        attribute('lifetime_minutes', resource.lifetimeMinutes),
        ...(resource.description === ''
          ? []
          : [attribute('description', resource.description)]),
      ]);
    case 'runner-trust':
      return withImportBlock(resource, nameOf(resource.key), importedAs, [
        ...refer.owner(resource),
        attribute('key', resource.key),
        attribute('issuer', resource.issuer),
        attribute('subject', resource.subject),
        attribute('audience', resource.audience),
        attribute('labels', [...resource.labels]),
        ...workingCopiesAttribute(resource.workingCopies),
      ]);
    case 'workspace-runners':
      return withImportBlock(resource, nameOf(resource.address), importedAs, [
        ...refer.owner(resource),
        attribute(
          'trusts',
          resource.trusts.map((each) => refer.trust(each)),
        ),
        attribute(
          'pools',
          resource.pools.map((each) => refer.pool(each)),
        ),
        ...(resource.workingCopies
          ? [
              attribute('working_copies', {
                store: resource.workingCopies.store,
              }),
            ]
          : []),
      ]);
    case 'runner-pool':
      return pool(resource, importedAs, refer);
    case 'egress':
      return egress(resource, importedAs, refer);
    case 'line':
      return line(resource, importedAs, refer);
    case 'skill':
      return skill(resource, importedAs, refer);
    case 'memory-set':
      return memorySet(resource, importedAs, refer);
    case 'integration':
      return integration(resource, importedAs, refer);
    case 'hook':
      return hook(resource, importedAs, refer);
    case 'harness-profile':
      return profile(resource, importedAs, refer);
    case 'agent':
      return agent(resource, importedAs, refer);
    case 'team-judge':
      return withImportBlock(resource, nameOf(resource.teamKey), importedAs, [
        ...refer.owner(resource),
        attribute('harness', resource.harness),
        attribute('profile', refer.profile(resource.teamKey, resource.profile)),
        attribute('model', resource.model),
        attribute('effort', resource.effort),
      ]);
  }
};

const renderedIn = (
  configuration: ExportableConfigurationDto,
  chosen: readonly ExportableResourceDto[],
): readonly Rendered[] => {
  const refer = References(moduleIndexOf(configuration));

  return chosen.map((each) => rendered(each, configuration, refer));
};

const providersOf = (provider: ExportableProviderDto): readonly HclBlock[] => [
  block(
    'terraform',
    [],
    [
      block(
        'required_providers',
        [],
        [
          attribute(TERRAFORM_PROVIDER, {
            source: provider.source,
            version: provider.version,
          }),
        ],
      ),
    ],
  ),
  block('provider', [TERRAFORM_PROVIDER], [attribute('url', provider.url)]),
];

export const workspaceTerraform = (
  configuration: ExportableConfigurationDto,
): readonly TerraformFile[] => {
  const all = renderedIn(
    configuration,
    [...configuration.resources].sort(inModuleOrder),
  );
  const variables = all.flatMap((each) => each.variables);
  const paths = [...new Set(all.map((each) => each.file))];

  return [
    {
      path: TERRAFORM_FILE,
      content: formatHcl(providersOf(configuration.provider)),
    },
    {
      path: IMPORTS_FILE,
      content: formatHcl(all.flatMap((each) => each.imports)),
    },
    ...paths.map((path) => ({
      path,
      content: formatHcl(
        all.filter((each) => each.file === path).flatMap((each) => each.blocks),
      ),
    })),
    ...(variables.length > 0
      ? [{ path: VARIABLES_FILE, content: formatHcl(variables) }]
      : []),
    GITIGNORE,
    ...all.flatMap((each) => each.files),
  ].sort(byPath);
};

export const resourceHcl = (
  configuration: ExportableConfigurationDto,
  resource: ExportableResourceDto,
): ResourceHcl => {
  const one = firstOf(renderedIn(configuration, [resource]));

  return {
    hcl: formatHcl([
      ...(one?.variables ?? []),
      ...(one?.imports ?? []),
      ...(one?.blocks ?? []),
    ]),
    files: [...(one?.files ?? [])].sort(byPath),
  };
};
