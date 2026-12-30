// What a line says of itself after its config was written, stored, read back and written again.
//
//   write a judge, then a config without one              // → no judge is left
//   write `maintenance {}` on a line from before it filed // → it goes on asking people
//   write back what was read                              // → the same again
import type { LineDefinition } from '@lines/application/contracts/line-definition.contract';
import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
import { ApplyLines } from '@lines/application/services/apply-lines.service';
import { LineCompiler } from '@lines/infrastructure/lines/line.compile';
import { DrizzleLineResources } from '@lines/infrastructure/persistence/drizzle/readers/line-resources.reader';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { LineTablesInMemory } from './line-tables-in-memory';

type Block = Readonly<Record<string, unknown>>;

interface Aspect {
  // What it adds to the line, and to its station Build.
  readonly line?: Block;
  readonly build?: Block;
  // The stations between Build and Completed, in their order.
  readonly more?: readonly Block[];
  // What is read back of a setting that is not read back just as it was written.
  readonly reads?: { readonly line?: Block; readonly build?: Block };
}

const SEARCH = {
  enabled: true,
  currency: 'USD',
  period: '7d',
  onAlert: true,
  cooldown: '3d',
  requestsPerDay: 3,
  catastropheMargin: 0.25,
  gateTasks: 6,
  gateWaitDays: 21,
};

const MAINTENANCE = {
  enabled: true,
  maxOpen: 2,
  searchMaxOpen: 1,
  search: 'automatic',
};

const ASPECTS = {
  'nothing more': {},
  'another name': { line: { name: 'Shipping' } },
  reviews: {
    line: {
      role: 'review',
      reviews: { start: 'opened', skip: { authors: ['Zoe', 'adam', 'zoe'] } },
    },
    reads: {
      line: {
        reviews: {
          start: 'opened',
          mention: '@spotlight',
          label: 'spotlight',
          skip: { spotlight: true, drafts: true, authors: ['adam', 'zoe'] },
        },
      },
    },
  },
  'a role': { line: { role: 'delivery' } },
  'two repositories': {
    line: {
      repositories: [
        { name: 'acme/web', setup: 'npm ci\n' },
        { name: 'acme/api', image: 'ghcr.io/acme/runner:1' },
      ],
    },
    reads: {
      line: {
        repositories: [
          { name: 'acme/api', image: 'ghcr.io/acme/runner:1' },
          { name: 'acme/web', setup: 'npm ci\n' },
        ],
      },
    },
  },
  'where it runs': {
    line: { runners: ['gpu', 'linux'], workingCopies: { store: 'copies' } },
    build: { runners: ['arm'] },
  },
  'warm sandboxes': { line: { warmSandboxes: 2 } },
  'a default assignee': { line: { defaultAssignee: 'ada@acme.test' } },
  'a default agent': { line: { defaultAgent: 'juno' } },
  'an empty replay check': {
    line: { replayCheck: {} },
    reads: { line: { replayCheck: { currency: 'USD', minGain: 0.05 } } },
  },
  'a replay check': {
    line: {
      replayCheck: {
        maxRegressions: 0,
        ceiling: 10,
        currency: 'EUR',
        minGain: 0.2,
      },
    },
  },
  'an empty search': {
    line: { search: {} },
    build: { search: {} },
    reads: { line: { search: SEARCH } },
  },
  'a search': {
    line: {
      search: {
        enabled: false,
        monthlyCeiling: 90,
        canaryMonthlyCeiling: 40,
        currency: 'EUR',
        ceiling: 10,
        period: '336h',
        onAlert: false,
        cooldown: '2d',
        requestsPerDay: 4,
        catastropheMargin: 0.5,
        gateTasks: 8,
        gateWaitDays: 30,
        keep: ['harness', 'model'],
      },
    },
    build: {
      search: {
        enabled: false,
        ceiling: 7,
        period: '5d',
        onAlert: false,
        cooldown: '24h',
        agent: { harness: 'claude-code', model: 'opus', effort: 'high' },
        iterations: 3,
        repeats: 2,
        objective: 'success',
        requestsPerDay: 1,
        keep: [],
      },
    },
  },
  'a source': {
    line: { source: { repository: 'acme/config', path: 'lines/delivery.tf' } },
  },
  'an empty maintenance': {
    line: { maintenance: { canary: {} } },
    build: { tools: ['pull-request'] },
    reads: { line: { maintenance: MAINTENANCE } },
  },
  // As long as the default, 14d, and still another text.
  'a canary window in hours': {
    line: { maintenance: { canary: { window: '336h' } } },
    build: { tools: ['pull-request'] },
    reads: {
      line: {
        maintenance: {
          ...MAINTENANCE,
          canary: {
            enabled: true,
            share: 0.3,
            window: '336h',
            margin: 0.05,
            harmMargin: 0.1,
            onPass: 'suggest',
          },
        },
      },
    },
  },
  'a maintenance': {
    line: {
      maintenance: {
        enabled: false,
        station: 'build',
        maxOpen: 5,
        searchMaxOpen: 3,
        file: 'automatic',
        search: 'ask',
        canary: { enabled: false, margin: 0.2 },
      },
    },
    reads: {
      line: {
        maintenance: {
          enabled: false,
          station: 'build',
          maxOpen: 5,
          searchMaxOpen: 3,
          file: 'automatic',
          search: 'ask',
          canary: {
            enabled: false,
            share: 0.3,
            window: '14d',
            margin: 0.2,
            harmMargin: 0.2,
            onPass: 'suggest',
          },
        },
      },
    },
  },
  'how it looks': {
    build: { name: 'Make', color: '#ABCDEF', description: 'Makes it.' },
    reads: { build: { color: '#abcdef' } },
  },
  'its agent': {
    build: {
      harness: 'claude-code',
      model: 'opus',
      effort: 'high',
      profile: 'careful',
      check: 'npm test\n',
    },
  },
  'no features': { build: { diffs: false, decisions: false, memories: false } },
  'a judge': {
    build: {
      judge: { claims: ['It builds.', 'It is small.', 'It is tested.'] },
    },
    reads: {
      build: {
        judge: {
          claims: ['It builds.', 'It is small.', 'It is tested.'],
          passThreshold: 1,
        },
      },
    },
  },
  'a judge with must-hold claims': {
    build: {
      judge: {
        claims: ['It builds.', 'It is small.', 'It is tested.'],
        passThreshold: 0.5,
        mustHold: ['It is tested.', 'It builds.'],
      },
    },
    reads: {
      build: {
        judge: {
          claims: ['It builds.', 'It is small.', 'It is tested.'],
          passThreshold: 0.5,
          mustHold: ['It builds.', 'It is tested.'],
        },
      },
    },
  },
  alerts: {
    build: {
      alerts: [
        { measure: 'merged_rate', below: 0, over: 5 },
        { measure: 'cost_per_run', above: 12, over: 1 },
        { measure: 'failed_rate', risesBy: 0.1, over: 9 },
        { measure: 'accepted_rate', fallsBy: 0.2, over: 3 },
      ],
    },
  },
  'tools and skills, not in the order of the alphabet': {
    build: {
      tools: ['pull-request', 'linear.comment', 'git'],
      skills: ['writing', 'grafana', 'api'],
    },
  },
  'more stations, and happenings': {
    line: {
      reactions: [
        { happening: 'github.checks.failed', from: 'verify', to: 'build' },
        { happening: 'github.checks.failed', from: 'build', to: 'verify' },
        { happening: 'github.checks.failed', to: 'release' },
      ],
    },
    build: { passesTo: ['release', 'verify'], ends: false },
    more: [
      { key: 'verify', name: 'Verify', passesTo: ['build', 'release'] },
      { key: 'release', name: 'Release', ends: true },
    ],
    reads: {
      line: {
        reactions: [
          { happening: 'github.checks.failed', to: 'release' },
          { happening: 'github.checks.failed', from: 'build', to: 'verify' },
          { happening: 'github.checks.failed', from: 'verify', to: 'build' },
        ],
      },
      build: { passesTo: ['verify', 'release'] },
    },
  },
} as const satisfies Record<string, Aspect>;

type Name = keyof typeof ASPECTS;

const isName = (name: string): name is Name => name in ASPECTS;

const NAMES = Object.keys(ASPECTS).filter(isName);

const aspectOf = (name: Name): Aspect => ASPECTS[name];

const written = (name: Name): Block => {
  const { line, build, more = [] } = aspectOf(name);

  return {
    key: 'delivery',
    name: 'Delivery',
    ...line,
    stations: [
      { key: 'backlog', name: 'Backlog', kind: 'backlog', passesTo: ['build'] },
      { key: 'build', name: 'Build', prompt: 'Do it.\n', ends: true, ...build },
      ...more,
      { key: 'completed', name: 'Completed', kind: 'completed' },
    ],
  };
};

interface History {
  // Made before new lines filed their maintenance by themselves.
  readonly old: boolean;
  readonly configs: readonly [first: Name, second: Name];
}

const HISTORIES: readonly History[] = [false, true].flatMap((old) =>
  NAMES.flatMap((first) =>
    NAMES.map((second) => ({ old, configs: [first, second] as const })),
  ),
);

const PLAIN = '#a3a8b0';

// The rule: a setting reads as it was last written, and one that was left out is not there, or is what it is by default.
const readOf = (name: Name, old: boolean): Block => {
  const { line, build, more = [], reads } = aspectOf(name);
  const read: Block = { ...line, ...reads?.line };
  const station = (each: Block): Block => {
    const works = each.kind === undefined;

    return {
      kind: 'work',
      color: PLAIN,
      diffs: works,
      decisions: works,
      memories: works,
      alerts: [],
      tools: [],
      skills: [],
      passesTo: [],
      ends: false,
      ...each,
    };
  };

  return {
    key: 'delivery',
    name: 'Delivery',
    repositories: [],
    warmSandboxes: 0,
    reactions: [],
    ...read,
    ...(typeof read.maintenance === 'object'
      ? {
          maintenance: {
            file: old ? 'ask' : 'automatic',
            ...read.maintenance,
          },
        }
      : {}),
    stations: [
      { key: 'backlog', name: 'Backlog', kind: 'backlog', passesTo: ['build'] },
      {
        key: 'build',
        name: 'Build',
        prompt: 'Do it.\n',
        ends: true,
        ...build,
        ...reads?.build,
      },
      ...more,
      { key: 'completed', name: 'Completed', kind: 'completed' },
    ].map(station),
  };
};

const model = ({ old, configs }: History) => {
  const [first, second] = configs.map((name) => readOf(name, old));

  return [
    { version: 1, definition: first },
    { version: 2, definition: second },
    { version: 3, definition: second },
  ];
};

const compiler = new LineCompiler(canaryTermsFor());

const planOf = (definition: unknown) => {
  const compiled = compiler.compile(definition);

  if (!compiled.ok) {
    throw new Error(compiled.problems.map(({ reason }) => reason).join('; '));
  }

  return compiled.line;
};

const PLANS = new Map(NAMES.map((name) => [name, planOf(written(name))]));

const driver = async (
  { old, configs }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const tables = new LineTablesInMemory();
  const lines = new DrizzleLineRepository(tables.context, {
    dispatch: async () => {},
  });
  const resources = new DrizzleLineResources(tables.context);
  let made = 0;
  const applying = new ApplyLines(
    lines,
    {
      lockedTaskCountsAt: async () => [],
      release: async () => {},
    },
    { lock: async () => {} },
    { generate: () => `id_${(made += 1)}` },
  );
  const lineOf = (team: string) =>
    applying.create(
      {
        id: TeamId.of(team),
        workspaceId: WorkspaceId.of('ws_1'),
        key: team,
        name: team,
        members: [],
      },
      planOf(written('nothing more')),
      changeActorIn(),
    );
  const { id } = await lineOf('team_1');
  const { id: another } = await lineOf('team_2');

  if (old) {
    tables.ageLines();
  }

  const read = async (lineId: LineId) => {
    const found = await resources.withId(lineId);

    return found && { version: found.version, definition: found.definition };
  };
  const apply = async (
    plan: ReturnType<typeof planOf>,
  ): Promise<{
    readonly version: number;
    readonly definition: LineDefinition;
  }> => {
    const line = await lines.find(id);

    if (!line) {
      throw new Error('The line is gone');
    }

    await applying.reconcile(line, plan, changeActorIn());

    const now = await read(id);

    if (!now) {
      throw new Error('The line cannot be read');
    }

    return now;
  };
  const untouched = JSON.stringify(await read(another));
  const reads = [];

  for (const name of configs) {
    reads.push(await apply(PLANS.get(name) ?? planOf(written(name))));
  }

  const last = reads[reads.length - 1];

  reads.push(await apply(planOf(last.definition)));

  observe('reads', reads);
  observe(
    'another line',
    JSON.stringify(await read(another)) === untouched ? 'the same' : 'changed',
  );
};

oracleProperty({
  id: 'lines-read-as-written',
  law: {
    statement:
      'A line reads back as its last config wrote it, whatever its config was before: every setting that is written is there, and of one that is left out nothing is left but its default. Written back as it was read, it stays the same, but for its version. How a line files its maintenance where its config does not say is as it was when the line was made. No other line changes.',
    authority:
      "line-resource.e2e-spec.ts: 'reads back as it is now, with every optional field filled in', 'stores a station’s judge and its alerts as written, in their order, and clears them once left out', 'stores the threshold a planned change is checked against, filling in what it leaves out, and clears it once left out' and 'files maintenance by itself on a new line whose block leaves file out, while a line made before keeps asking (DOP-1)'. line-definition.render.spec.ts: 'renders back the definition it was compiled from', 'renders routes and reactions in station order, whatever order they were written in' and 'renders repositories in code point order, with the image and setup each names'.",
    limits:
      'That a line is refused a maintenance station from which no pull request can open is in line-resource.e2e-spec.ts, so Build can open them wherever maintenance is on here. Two configs after a plain one, each with one part of a config written out: parts that only fail together are not found. The tables are in memory: a second reading of the few queries that are used here, which passes over limit() and returning() and answers in no order where none is asked for. It joins only on two columns that are equal, and orders text by its code points. Nothing is written between two queries, so that the parts of a line belong to its version is in line-read-races.e2e-spec.ts. That Postgres keeps the columns, their constraints and their keys is in line-resource.e2e-spec.ts. Rows stored by an older version, with settings that did not exist, are not here. The lines are changed one after another.',
  },
  owns: [
    'src/contexts/lines/infrastructure/lines/line.compile.ts#compileLine',
    'src/contexts/lines/infrastructure/lines/line.compile.ts#compileStation',
    'src/contexts/lines/infrastructure/lines/line-definition.render.ts#renderLine',
    'src/contexts/lines/infrastructure/persistence/drizzle/repositories/line.repository.ts#DrizzleLineRepository.stored',
    'src/contexts/lines/infrastructure/persistence/drizzle/line-hydration.ts#toLine',
    'src/contexts/lines/infrastructure/persistence/drizzle/line-hydration.ts#toStation',
    'src/contexts/lines/infrastructure/persistence/drizzle/line-rows.of.ts#stationColumnsOf',
    'src/contexts/lines/domain/value-objects/maintenance-policy.vo.ts#MaintenancePolicy.withDefaults',
    'src/contexts/lines/domain/value-objects/maintenance-policy.vo.ts#MaintenancePolicy.filingByDefault',
  ],
  histories: HISTORIES,
  label: ({ old, configs }) =>
    `${old ? 'an old line' : 'a new line'}: ${configs.join(', then ')}`,
  resolve: (history) => history,
  model,
  driver: noting(driver),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reads',
      'the line reads as it was last written',
      seen(observations, 'reads'),
      expected,
    ) ??
    differs(
      'another line',
      'no other line changes',
      seen(observations, 'another line'),
      'the same',
    ) ??
    pass,
  calibrations: [
    {
      name: 'nothing was stored',
      law: 'the line reads as it was last written',
      history: { enumerated: 0 },
      corrupt: saying('reads', []),
    },
    {
      name: 'another line changed too',
      law: 'no other line changes',
      history: { enumerated: 0 },
      corrupt: saying('another line', 'changed'),
    },
  ],
});
