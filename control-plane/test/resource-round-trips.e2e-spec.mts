import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { oracleProperty } from '@tanstack/oracles';
import fc from 'fast-check';
import type { Test } from 'supertest';
import { afterAll, beforeAll } from 'vitest';

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import { judgedBy } from './support/laws.mjs';
import * as schema from './support/schema';
import { eq } from './support/sql';
import { seatTeam } from './support/team';

type Fields = Readonly<Record<string, unknown>>;

const objectOf = (value: unknown): object => {
  if (typeof value !== 'object' || value === null) {
    throw new Error('expected the stored definition to be an object');
  }

  return value;
};

type Stored = Fields & {
  readonly id: string;
  readonly version: number;
  readonly address: string;
};

interface Draft {
  readonly body: Fields;
  readonly expected: Fields;
}

interface ResourceKind {
  readonly id: string;
  readonly owns: readonly string[];
  readonly kind: string;
  readonly plural: string;
  readonly keys: fc.Arbitrary<string>;
  readonly drafts: (key: string) => fc.Arbitrary<Draft>;
  readonly writable: (stored: Fields) => object;
  readonly parts: (
    db: DrizzleDatabase,
    id: string,
  ) => Promise<ReadonlyMap<string, string>>;
}

const TIMEOUT = 300_000;
const CONFLICT = 'urn:spotlight:problem:version-conflict';
const NOT_FOUND = 'urn:spotlight:problem:not-found';

const slug = fc.stringMatching(/^[a-z][a-z0-9]{0,7}(-[a-z0-9]{1,6}){0,2}$/);

const padding = fc.constantFrom('', ' ', '  ', '\t', '\n');

const written = fc
  .tuple(padding, fc.string({ minLength: 1, maxLength: 30 }), padding)
  .filter(([, text]) => text.trim().length > 0);

const positiveShare = fc.double({
  min: 0,
  max: 1,
  minExcluded: true,
  noNaN: true,
});

const someOf = <T,>(items: readonly T[], most: number): fc.Arbitrary<T[]> =>
  fc.shuffledSubarray([...items], {
    maxLength: Math.min(most, items.length),
  });

const WORK_KEYS = [
  'triage',
  'implementation',
  'code-review',
  'verify',
  'ship',
] as const;
const PLAIN_COLOR = '#a3a8b0';
const TOOLS = [
  'pull-request',
  'checks',
  'open-tasks',
  'review',
  'review-comment',
  'linear.comment',
];
const SKILLS = ['grafana', 'runbooks', 'deploys'];
const HAPPENINGS = [
  'github.checks.failed',
  'github.pull_request.merged',
  'linear.issue.created',
];
const REPOSITORIES = [
  'acme/api',
  'acme/web',
  'Acme/Docs',
  'tools/cli',
  'acme/infra',
];
const IMAGES = [
  'ghcr.io/acme/runner:main',
  `ghcr.io/acme/runner@sha256:${'e'.repeat(64)}`,
];
const MEASURES = [
  'sent_back_rate',
  'accepted_rate',
  'checks_failed_rate',
  'failed_rate',
  'merged_rate',
  'cost_per_run',
] as const;
const CONDITIONS = ['risesBy', 'above', 'fallsBy', 'below'] as const;

const alert = fc
  .record({
    measure: fc.constantFrom(...MEASURES),
    condition: fc.constantFrom(...CONDITIONS),
    rate: positiveShare,
    amount: fc.double({ min: 0, max: 500, minExcluded: true, noNaN: true }),
    over: fc.integer({ min: 1, max: 500 }),
  })
  .map(({ measure, condition, rate, amount, over }) => ({
    measure,
    [condition]: measure === 'cost_per_run' ? amount : rate,
    over,
  }));

const alerts = fc.uniqueArray(alert, {
  maxLength: 3,
  selector: (each) =>
    `${each.measure}:${CONDITIONS.find((condition) => condition in each)}`,
});

const judge = fc.record({
  claims: fc.array(written, { minLength: 1, maxLength: 3 }),
  passThreshold: fc.option(positiveShare, { nil: undefined }),
});

type Judge = typeof judge extends fc.Arbitrary<infer T> ? T : never;

const writtenJudge = (each: Judge) => ({
  claims: each.claims.map(([before, text, after]) => before + text + after),
  ...(each.passThreshold === undefined
    ? {}
    : { passThreshold: each.passThreshold }),
});

const storedJudge = (each: Judge) => ({
  claims: each.claims.map(([before, text, after]) =>
    (before + text + after).trim(),
  ),
  passThreshold: each.passThreshold ?? 1,
});

const color = fc.option(
  fc
    .tuple(fc.stringMatching(/^#[0-9a-f]{6}$/), fc.boolean())
    .map(([hex, upper]) => ({ hex, written: upper ? hex.toUpperCase() : hex })),
  { nil: undefined },
);

const workStation = (key: string, keys: readonly string[]) =>
  fc.record({
    key: fc.constant(key),
    name: written,
    color,
    kindWritten: fc.boolean(),
    explicit: fc.boolean(),
    description: fc.option(written, { nil: undefined }),
    harness: fc.option(fc.constantFrom('claude-code', 'codex'), {
      nil: undefined,
    }),
    model: fc.option(fc.constantFrom('opus', 'gpt-5', 'sonnet-4'), {
      nil: undefined,
    }),
    effort: fc.option(fc.constantFrom('low', 'medium', 'high', 'max'), {
      nil: undefined,
    }),
    profile: fc.option(fc.constantFrom('careful', 'fast'), { nil: undefined }),
    prompt: fc.option(
      fc
        .tuple(written, fc.constantFrom('', '\n'))
        .map(([parts, ending]) => [...parts, ending]),
      { nil: undefined },
    ),
    check: fc.option(fc.constantFrom('npm test', 'make check\n'), {
      nil: undefined,
    }),
    diffs: fc.boolean(),
    decisions: fc.boolean(),
    memories: fc.boolean(),
    judge: fc.option(judge, { nil: undefined }),
    alerts,
    tools: someOf(TOOLS, 3),
    skills: someOf(SKILLS, 2),
    passesTo: someOf(
      keys.filter((each) => each !== key),
      3,
    ),
    ends: fc.boolean(),
  });

type WorkStation =
  ReturnType<typeof workStation> extends fc.Arbitrary<infer T> ? T : never;

const repository = fc.record({
  imaged: fc.boolean(),
  setup: fc.option(fc.constantFrom('npm ci', 'pnpm install\n'), {
    nil: undefined,
  }),
  dotGit: fc.boolean(),
});

const line = (keys: readonly string[]) => {
  const stationKeys = ['backlog', ...keys, 'completed'];

  return fc.record({
    name: written,
    backlogName: written,
    completedName: written,
    backlogColor: color,
    backlogPassesTo: someOf(keys, 3),
    work: fc.tuple(...keys.map((key) => workStation(key, keys))),
    repositories: someOf(REPOSITORIES, 3).chain((names) =>
      fc.tuple(
        ...names.map((name) => repository.map((each) => ({ name, ...each }))),
      ),
    ),
    image: fc.constantFrom(...IMAGES),
    reactions: fc.uniqueArray(
      fc.record({
        happening: fc.constantFrom(...HAPPENINGS),
        from: fc.option(fc.constantFrom(...stationKeys), { nil: null }),
        to: fc.constantFrom(...stationKeys),
      }),
      {
        maxLength: 4,
        selector: (each) => `${each.happening}@${each.from ?? ''}`,
      },
    ),
    warmSandboxes: fc.option(fc.integer({ min: 0, max: 5 }), {
      nil: undefined,
    }),
    replayCheck: fc.option(
      fc.record(
        {
          maxRegressions: fc.integer({ min: 0, max: 5 }),
          ceiling: fc.double({
            min: 0,
            max: 1000,
            minExcluded: true,
            noNaN: true,
          }),
          currency: fc.constantFrom('usd', 'EUR', 'Gbp'),
          minGain: positiveShare,
        },
        { requiredKeys: [], noNullPrototype: true },
      ),
      { nil: undefined },
    ),
    source: fc.option(
      fc.record(
        {
          repository: fc.constantFrom('acme/platform', 'acme/config'),
          path: fc.constantFrom('main.tf', 'teams/core/delivery.tf'),
        },
        { noNullPrototype: true },
      ),
      { nil: undefined },
    ),
  });
};

type LineModel =
  ReturnType<typeof line> extends fc.Arbitrary<infer T> ? T : never;

const joined = (parts: readonly string[]): string => parts.join('');

const trimmed = (parts: readonly string[]): string => joined(parts).trim();

const present = <V,>(key: string, value: V | undefined): Fields =>
  value === undefined ? {} : { [key]: value };

const lineDraft = (
  key: string,
  keys: readonly string[],
  model: LineModel,
): Draft => {
  const position = (station: string): number =>
    ['backlog', ...keys, 'completed'].indexOf(station);
  const byPosition = (stations: readonly string[]): string[] =>
    [...stations].sort((one, other) => position(one) - position(other));
  const checksLayers = model.work.some(
    (each) => each.check !== undefined && each.diffs,
  );
  const repositories = model.repositories.map((each) => ({
    name: each.name,
    image: each.imaged ? model.image : undefined,
    setup: each.setup ?? (checksLayers ? 'npm ci' : undefined),
    written: each.dotGit ? `${each.name}.git` : each.name,
  }));

  const writtenWork = (each: WorkStation): Fields => ({
    key: each.key,
    name: joined(each.name),
    ...(each.kindWritten ? { kind: 'work' } : {}),
    ...present('color', each.color?.written),
    ...present('description', each.description && joined(each.description)),
    ...present('harness', each.harness),
    ...present('model', each.model),
    ...present('effort', each.effort),
    ...present('profile', each.profile),
    ...present('prompt', each.prompt && joined(each.prompt)),
    ...present('check', each.check),
    ...(each.explicit || !each.diffs ? { diffs: each.diffs } : {}),
    ...(each.explicit || !each.decisions ? { decisions: each.decisions } : {}),
    ...(each.explicit || !each.memories ? { memories: each.memories } : {}),
    ...present('judge', each.judge && writtenJudge(each.judge)),
    ...(each.explicit || each.alerts.length > 0 ? { alerts: each.alerts } : {}),
    ...(each.explicit || each.tools.length > 0 ? { tools: each.tools } : {}),
    ...(each.explicit || each.skills.length > 0 ? { skills: each.skills } : {}),
    ...(each.explicit || each.passesTo.length > 0
      ? { passesTo: each.passesTo }
      : {}),
    ...(each.explicit || each.ends ? { ends: each.ends } : {}),
  });

  const storedWork = (each: WorkStation): Fields => ({
    key: each.key,
    name: trimmed(each.name),
    kind: 'work',
    color: each.color?.hex ?? PLAIN_COLOR,
    ...present('description', each.description && joined(each.description)),
    ...present('harness', each.harness),
    ...present('model', each.model),
    ...present('effort', each.effort),
    ...present('profile', each.profile),
    ...present('prompt', each.prompt && joined(each.prompt)),
    ...present('check', each.check),
    diffs: each.diffs,
    decisions: each.decisions,
    memories: each.memories,
    ...present('judge', each.judge && storedJudge(each.judge)),
    alerts: each.alerts,
    tools: each.tools,
    skills: each.skills,
    passesTo: byPosition(each.passesTo),
    ends: each.ends,
  });

  const idle = (
    station: 'backlog' | 'completed',
    name: readonly string[],
    shown: LineModel['backlogColor'],
    passesTo: readonly string[],
  ) => ({
    body: {
      key: station,
      name: joined(name),
      kind: station,
      ...present('color', shown?.written),
      ...(passesTo.length > 0 ? { passesTo } : {}),
    },
    expected: {
      key: station,
      name: trimmed(name),
      kind: station,
      color: shown?.hex ?? PLAIN_COLOR,
      diffs: false,
      decisions: false,
      memories: false,
      alerts: [],
      tools: [],
      skills: [],
      passesTo: byPosition(passesTo),
      ends: false,
    },
  });

  const backlog = idle(
    'backlog',
    model.backlogName,
    model.backlogColor,
    model.backlogPassesTo,
  );
  const completed = idle('completed', model.completedName, undefined, []);
  const replayCheck = model.replayCheck && {
    // Unwritten, each stays unwritten: Spotlight sizes the limit to the station's replay noise (R11-F16) and the ceiling to each plan (R11 F1).
    ...present('maxRegressions', model.replayCheck.maxRegressions),
    ...present('ceiling', model.replayCheck.ceiling),
    currency: (model.replayCheck.currency ?? 'usd').toUpperCase(),
    minGain: model.replayCheck.minGain ?? 0.05,
  };
  const reactionOrder = (
    one: LineModel['reactions'][number],
    other: LineModel['reactions'][number],
  ): number =>
    (one.happening < other.happening ? -1 : 0) ||
    (one.happening > other.happening ? 1 : 0) ||
    (one.from === null ? -1 : position(one.from)) -
      (other.from === null ? -1 : position(other.from)) ||
    position(one.to) - position(other.to);

  return {
    body: {
      key,
      name: joined(model.name),
      ...(repositories.length > 0
        ? {
            repositories: repositories.map((each) => ({
              name: each.written,
              ...present('image', each.image),
              ...present('setup', each.setup),
            })),
          }
        : {}),
      stations: [backlog.body, ...model.work.map(writtenWork), completed.body],
      ...(model.reactions.length > 0
        ? {
            reactions: model.reactions.map((each) => ({
              happening: each.happening,
              ...(each.from === null ? {} : { from: each.from }),
              to: each.to,
            })),
          }
        : {}),
      ...present('warmSandboxes', model.warmSandboxes),
      ...present('replayCheck', model.replayCheck),
      ...present('source', model.source),
    },
    expected: {
      key,
      name: trimmed(model.name),
      repositories: [...repositories]
        .sort((one, other) => (one.name < other.name ? -1 : 1))
        .map((each) => ({
          name: each.name,
          ...present('image', each.image),
          ...present('setup', each.setup),
        })),
      warmSandboxes: model.warmSandboxes ?? 0,
      stations: [
        backlog.expected,
        ...model.work.map(storedWork),
        completed.expected,
      ],
      reactions: [...model.reactions].sort(reactionOrder).map((each) => ({
        happening: each.happening,
        ...(each.from === null ? {} : { from: each.from }),
        to: each.to,
      })),
      ...present('replayCheck', replayCheck),
      ...present('source', model.source),
    },
  };
};

const LINES: ResourceKind = {
  id: 'line-round-trips',
  owns: [
    'src/contexts/lines/application/commands/handlers/create-line.handler.ts#CreateLineHandler.execute',
    'src/contexts/lines/application/commands/handlers/update-line.handler.ts#UpdateLineHandler.execute',
    'src/contexts/lines/application/commands/handlers/delete-line.handler.ts#DeleteLineHandler.execute',
  ],
  kind: 'line',
  plural: 'lines',
  keys: slug,
  drafts: (key) =>
    fc
      .uniqueArray(fc.constantFrom(...WORK_KEYS), { maxLength: 4 })
      .chain((keys) => line(keys).map((model) => lineDraft(key, keys, model))),
  writable: (stored) => objectOf(stored.definition),
  parts: async (db, id) =>
    new Map(
      (
        await db
          .select({ key: schema.station.key, id: schema.station.id })
          .from(schema.station)
          .where(eq(schema.station.lineId, id))
      ).map((each) => [each.key, each.id]),
    ),
};

const RULE_KINDS = ['read', 'edit', 'execute'] as const;
const DECISIONS = ['allow', 'ask', 'deny'] as const;
const PATTERNS = [
  'npm test *',
  '.env',
  'git push *',
  'src/**',
  'docs/*.md',
  'secrets/**',
];
const NATIVE: readonly Fields[] = [
  {},
  { 'claude-code': { includeCoAuthoredBy: false } },
  { codex: 'model_verbosity = "low"\n' },
  {
    'claude-code': { includeCoAuthoredBy: false, env: { FOO: 'bar' } },
    codex: 'model_verbosity = "low"\n',
  },
];

const rule = fc.record({
  decision: fc.constantFrom(...DECISIONS),
  kind: fc.constantFrom(...RULE_KINDS),
  pattern: fc.option(fc.constantFrom(...PATTERNS), { nil: null }),
  inside: padding,
  outside: padding,
});

const server = fc.record({
  name: fc.constantFrom('linear', 'github', 'sentry', 'grafana-cloud'),
  command: fc.constantFrom('npx', 'uvx', 'node'),
  around: padding,
  args: fc.array(fc.string({ maxLength: 12 }), { maxLength: 3 }),
  env: fc.dictionary(
    fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,10}$/),
    fc.stringMatching(/^[a-z0-9 ._-]{0,12}$/),
    { maxKeys: 3, noNullPrototype: true },
  ),
  explicit: fc.boolean(),
});

const profile = fc.record({
  rules: fc.uniqueArray(rule, {
    maxLength: 6,
    selector: (each) => `${each.kind}(${each.pattern ?? ''})`,
  }),
  servers: fc.uniqueArray(server, {
    maxLength: 3,
    selector: (each) => each.name,
  }),
  native: fc.constantFrom(...NATIVE),
  explicit: fc.boolean(),
});

type ProfileModel = typeof profile extends fc.Arbitrary<infer T> ? T : never;

const profileDraft = (key: string, model: ProfileModel): Draft => {
  const listed = (decision: (typeof DECISIONS)[number], shown: boolean) =>
    model.rules
      .filter((each) => each.decision === decision)
      .map((each) =>
        shown
          ? `${each.kind}${each.pattern === null ? '' : `(${each.pattern})`}`
          : `${each.outside}${each.kind}${each.pattern === null ? '' : `(${each.inside}${each.pattern}${each.inside})`}${each.outside}`,
      );
  const permissions = (shown: boolean) =>
    Object.fromEntries(
      DECISIONS.flatMap((decision) => {
        const rules = listed(decision, shown);

        return shown || model.explicit || rules.length > 0
          ? [[decision, rules]]
          : [];
      }),
    );

  return {
    body: {
      key,
      ...(model.explicit || model.rules.length > 0
        ? { permissions: permissions(false) }
        : {}),
      ...(model.explicit || model.servers.length > 0
        ? {
            mcpServers: model.servers.map((each) => ({
              name: `${each.around}${each.name}${each.around}`,
              command: `${each.around}${each.command}${each.around}`,
              ...(each.explicit || each.args.length > 0
                ? { args: each.args }
                : {}),
              ...(each.explicit || Object.keys(each.env).length > 0
                ? { env: each.env }
                : {}),
            })),
          }
        : {}),
      ...(model.explicit || Object.keys(model.native).length > 0
        ? { native: model.native }
        : {}),
    },
    expected: {
      key,
      permissions: permissions(true),
      mcpServers: model.servers.map((each) => ({
        name: each.name,
        command: each.command,
        args: each.args,
        env: each.env,
      })),
      native: model.native,
    },
  };
};

const PROFILES: ResourceKind = {
  id: 'harness-profile-round-trips',
  owns: [
    'src/contexts/configuration/application/commands/handlers/create-harness-profile.handler.ts#CreateHarnessProfileHandler.execute',
    'src/contexts/configuration/application/commands/handlers/update-harness-profile.handler.ts#UpdateHarnessProfileHandler.execute',
    'src/contexts/configuration/application/commands/handlers/delete-harness-profile.handler.ts#DeleteHarnessProfileHandler.execute',
  ],
  kind: 'harness profile',
  plural: 'harness-profiles',
  keys: slug,
  drafts: (key) => profile.map((model) => profileDraft(key, model)),
  writable: (stored) => ({
    key: stored.key,
    permissions: stored.permissions,
    mcpServers: stored.mcpServers,
    native: stored.native,
  }),
  parts: async () => new Map(),
};

const same = (one: unknown, other: unknown): boolean =>
  isDeepStrictEqual(one, other);

const sameButVersion = (one: Stored, other: Stored): boolean =>
  same({ ...one, version: other.version }, other);

const keptAcross = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): boolean =>
  [...before].every(([key, id]) => !after.has(key) || after.get(key) === id);

let app: INestApplication;
let db: DrizzleDatabase;

beforeAll(async () => {
  app = await openApp();
  db = app.get<DrizzleDatabase>(DRIZZLE);
}, 60_000);

afterAll(async () => {
  await app.close();
});

const opened = async (resource: ResourceKind) => {
  const workspaceId = `round-trips-${randomUUID().slice(0, 8)}`;
  const { owner } = await seatTeam(db, workspaceId);
  const item = (id: string) => `/api/v1/resources/${resource.plural}/${id}`;
  const signed = <T extends Test>(test: T): T =>
    test.set(TEST_USER_HEADER, owner);

  return {
    create: async (body: Fields): Promise<Answer<Stored>> =>
      signed(
        served(app).post(
          `/api/v1/resources/teams/${workspaceId}/${resource.plural}`,
        ),
      )
        .set('Idempotency-Key', randomUUID())
        .send(body),
    read: async (id: string): Promise<Answer<Stored>> =>
      signed(served(app).get(item(id))),
    update: async (
      id: string,
      version: number,
      body: object,
    ): Promise<Answer<Stored>> =>
      signed(served(app).put(item(id)))
        .set('If-Match', `"${version}"`)
        .send(body),
    remove: async (id: string, version: number): Promise<Answer<Fields>> =>
      signed(served(app).delete(item(id))).set('If-Match', `"${version}"`),
    imported: async (address: string): Promise<Answer<Fields>> =>
      signed(
        served(app).get(
          `/api/v1/resources/workspaces/${workspaceId}/${resource.plural}/import?address=${encodeURIComponent(address)}`,
        ),
      ),
  };
};

const refusedAs = (answer: Answer<Fields>, status: number, type: string) =>
  answer.status === status && answer.body.type === type;

// What is written of one resource, on its own by each of the laws.
interface Written {
  readonly first: Draft;
  readonly second: Draft;
  readonly again: 'the same body' | 'the read-back definition';
  readonly refused: 'change' | 'delete';
  readonly stale: 'its first version' | number;
  readonly racing: readonly Draft[];
  readonly deletes: number;
}

const writtenOf = (resource: ResourceKind): fc.Arbitrary<Written> =>
  resource.keys.chain((key) =>
    fc.record<Written>({
      first: resource.drafts(key),
      second: resource.drafts(key),
      again: fc.constantFrom('the same body', 'the read-back definition'),
      refused: fc.constantFrom('change', 'delete'),
      stale: fc.oneof(
        fc.constant('its first version' as const),
        fc.integer({ min: 1, max: 1_000 }),
      ),
      racing: fc.array(resource.drafts(key), { minLength: 2, maxLength: 4 }),
      deletes: fc.integer({ min: 1, max: 3 }),
    }),
  );

type Checked = Readonly<Record<string, boolean>>;

const allSo = (checked: Checked): boolean =>
  Object.values(checked).every((each) => each);

// What a law makes of the answers that came, and of the same answers with one of them wrong.
interface Tried {
  readonly answered: Checked;
  readonly answeredWrongly: Checked;
}

interface Trial {
  readonly law: string;
  readonly tried: (resource: ResourceKind, written: Written) => Promise<Tried>;
}

const trial = <Answers,>(each: {
  readonly law: string;
  readonly answers: (
    resource: ResourceKind,
    written: Written,
  ) => Promise<Answers>;
  readonly checked: (
    resource: ResourceKind,
    written: Written,
    answers: Answers,
  ) => Checked;
  readonly wrong: (answers: Answers, written: Written) => Answers;
}): Trial => ({
  law: each.law,
  tried: async (resource, written) => {
    const answers = await each.answers(resource, written);

    return {
      answered: each.checked(resource, written, answers),
      answeredWrongly: each.checked(
        resource,
        written,
        each.wrong(answers, written),
      ),
    };
  },
});

const READ_BACK = trial({
  law: 'it reads back each create and change as written, but for the normalisation the API documents',
  answers: async (resource, { first, second }) => {
    const api = await opened(resource);
    const created = await api.create(first.body);
    const readAfterCreate = await api.read(created.body.id);
    const partsBefore = await resource.parts(db, created.body.id);
    const changed = await api.update(
      created.body.id,
      created.body.version,
      second.body,
    );

    return {
      created,
      readAfterCreate,
      partsBefore,
      changed,
      readAfterChange: await api.read(created.body.id),
      partsAfter: await resource.parts(db, created.body.id),
    };
  },
  checked: (
    resource,
    { first, second },
    {
      created,
      readAfterCreate,
      partsBefore,
      changed,
      readAfterChange,
      partsAfter,
    },
  ) => ({
    'it is created': created.status === 201,
    'it is created as written': same(
      resource.writable(created.body),
      first.expected,
    ),
    'it is read as created': same(readAfterCreate.body, created.body),
    'it is changed': changed.status === 200,
    'it is changed as written': same(
      resource.writable(changed.body),
      second.expected,
    ),
    'it is read as changed': same(readAfterChange.body, changed.body),
    'its version rose': changed.body.version > created.body.version,
    'its parts keep their ids': keptAcross(partsBefore, partsAfter),
  }),
  // The change was answered, but not stored.
  wrong: (answers) => ({
    ...answers,
    readAfterChange: answers.readAfterCreate,
  }),
});

const APPLIED_AGAIN = trial({
  law: 'the same definition, or the one it read back, changes nothing but its version',
  answers: async (resource, { first, again }) => {
    const api = await opened(resource);
    const created = await api.create(first.body);
    const partsBefore = await resource.parts(db, created.body.id);
    const reapplied = await api.update(
      created.body.id,
      created.body.version,
      again === 'the same body' ? first.body : resource.writable(created.body),
    );

    return {
      created,
      partsBefore,
      reapplied,
      read: await api.read(created.body.id),
      partsAfter: await resource.parts(db, created.body.id),
    };
  },
  checked: (
    _resource,
    _written,
    { created, partsBefore, reapplied, read, partsAfter },
  ) => ({
    'it is created': created.status === 201,
    'it is applied again': reapplied.status === 200,
    'only its version differs': sameButVersion(reapplied.body, created.body),
    'it is read as applied': same(read.body, reapplied.body),
    'its version rose': reapplied.body.version > created.body.version,
    'its parts are the same': same(partsAfter, partsBefore),
  }),
  // It was made anew instead of kept.
  wrong: (answers) => {
    const body = { ...answers.reapplied.body, id: randomUUID() };

    return {
      ...answers,
      reapplied: { ...answers.reapplied, body },
      read: { ...answers.read, body },
    };
  },
});

const REFUSED_AT_A_VERSION = trial({
  law: 'a change or delete at a version that is not current is refused with the current one, and changes nothing',
  answers: async (resource, { first, second, refused, stale }) => {
    const api = await opened(resource);
    const created = await api.create(first.body);
    const changed = await api.update(
      created.body.id,
      created.body.version,
      second.body,
    );
    const version =
      stale === 'its first version'
        ? created.body.version
        : changed.body.version + stale;

    return {
      created,
      changed,
      attempt:
        refused === 'change'
          ? await api.update(created.body.id, version, first.body)
          : await api.remove(created.body.id, version),
      read: await api.read(created.body.id),
    };
  },
  checked: (_resource, _written, { changed, attempt, read }) => ({
    'it is changed': changed.status === 200,
    'the attempt is refused': refusedAs(attempt, 409, CONFLICT),
    'the refusal names the current version':
      attempt.body.currentVersion === changed.body.version,
    'it is kept': same(read.body, changed.body),
  }),
  // The attempt was refused, but it went through.
  wrong: (answers) => ({ ...answers, read: answers.created }),
});

const CHANGED_AT_ONCE = trial({
  law: 'one of several changes at the same version goes through, and is kept',
  answers: async (resource, { first, racing }) => {
    const api = await opened(resource);
    const created = await api.create(first.body);

    return {
      answers: await Promise.all(
        racing.map((each) =>
          api.update(created.body.id, created.body.version, each.body),
        ),
      ),
      read: await api.read(created.body.id),
    };
  },
  checked: (resource, { racing }, { answers, read }) => {
    const won = answers.flatMap((answer, at) =>
      answer.status === 200 ? [{ answer, draft: racing[at] }] : [],
    );
    const winner = firstOf(won);

    return {
      'one change went through': won.length === 1,
      ...(winner && {
        'it is stored as written': same(
          resource.writable(winner.answer.body),
          winner.draft.expected,
        ),
        'every other is refused, and names its version': answers
          .filter((answer) => answer !== winner.answer)
          .every(
            (answer) =>
              refusedAs(answer, 409, CONFLICT) &&
              answer.body.currentVersion === winner.answer.body.version,
          ),
        'it is kept': same(read.body, winner.answer.body),
      }),
    };
  },
  // Every one of them went through, and the last one was kept.
  wrong: ({ answers, read }) => ({
    answers: answers.map(() => read),
    read,
  }),
});

const DELETED_AND_CREATED = trial({
  law: 'it is gone after a delete, and can be created again at its address',
  answers: async (resource, { first, second, deletes }) => {
    const api = await opened(resource);
    const created = await api.create(first.body);

    return {
      created,
      removed: await Promise.all(
        Array.from({ length: deletes }, () =>
          api.remove(created.body.id, created.body.version),
        ),
      ),
      read: await api.read(created.body.id),
      imported: await api.imported(created.body.address),
      again: await api.remove(created.body.id, created.body.version),
      recreated: await api.create(second.body),
    };
  },
  checked: (
    resource,
    { second },
    { created, removed, read, imported, again, recreated },
  ) => ({
    'one delete removed it':
      removed.filter((each) => each.status === 204).length === 1,
    'every other found nothing': removed
      .filter((each) => each.status !== 204)
      .every((each) => refusedAs(each, 404, NOT_FOUND)),
    'it is not read': refusedAs(read, 404, NOT_FOUND),
    'it is not imported': refusedAs(imported, 404, NOT_FOUND),
    'a later delete finds nothing': refusedAs(again, 404, NOT_FOUND),
    'it is created again': recreated.status === 201,
    'it has another id': recreated.body.id !== created.body.id,
    'it has the same address': recreated.body.address === created.body.address,
    'it is stored as written': same(
      resource.writable(recreated.body),
      second.expected,
    ),
  }),
  // The delete was answered, but it is still there.
  wrong: (answers) => ({
    ...answers,
    read: { ...answers.created, status: 200 },
  }),
});

const LAWS = [
  READ_BACK,
  APPLIED_AGAIN,
  REFUSED_AT_A_VERSION,
  CHANGED_AT_ONCE,
  DELETED_AND_CREATED,
] as const;

for (const resource of [LINES, PROFILES]) {
  oracleProperty({
    id: resource.id,
    law: {
      statement: `A ${resource.kind} that Terraform writes through the resource API is read back as it was written, but for the normalisation that the API documents. The same definition again changes nothing but the version. A change or delete at another version than the current one is refused, and one of several at the same version goes through. After a delete it is gone, and it can be created again at its address.`,
      authority:
        "The tests this replaces: 'reads back each create and change as written, but for the normalisation the API documents', 'changes nothing but its version when the same definition, or the one it read back, is applied again', 'refuses a change or delete at a version that is not current, naming the current one, and keeps what it stored', 'lets exactly one of several changes at the same version through, and keeps that one', 'is gone after a delete, finds nothing for any other delete, and can be created again at its address'.",
      limits:
        'One resource for each law, in a team of its own. The definitions are valid ones; which ones are refused is checked by the unit tests.',
    },
    owns: [...resource.owns],
    histories: {
      arbitrary: writtenOf(resource),
      // Twice as many as each of the tests before it had, as the laws now share what is written.
      runs: 24,
      fixedSeeds: [],
    },
    timeout: TIMEOUT,
    // The laws are tried at the same time, each on a resource of its own.
    ...judgedBy<Written, readonly Tried[]>(
      (written) =>
        Promise.all(LAWS.map(({ tried }) => tried(resource, written))),
      LAWS.map(({ law }, at) => ({
        law,
        holds: (outcome) =>
          allSo(outcome[at]?.answered ?? { 'it was tried': false }),
        broken: {
          shows: (outcome) =>
            outcome.map(({ answeredWrongly }) => ({
              answered: answeredWrongly,
              answeredWrongly,
            })),
        },
      })),
    ),
  });
}

const repeatingARoute = slug.chain((key) =>
  fc
    .uniqueArray(fc.constantFrom(...WORK_KEYS), {
      minLength: 1,
      maxLength: 4,
    })
    .chain((keys) =>
      line(keys).map((model) => {
        const [twice = 'ship'] = keys;

        return lineDraft(key, keys, {
          ...model,
          backlogPassesTo: [
            twice,
            ...model.backlogPassesTo.filter((each) => each !== twice),
            twice,
          ],
        });
      }),
    ),
);

oracleProperty({
  id: 'line-routes-written-twice',
  law: {
    statement: 'A line that writes a route twice is refused.',
    authority:
      "The test this replaces: 'refuses a line that writes a route twice'.",
    limits: 'Only a route from the backlog is written twice.',
  },
  owns: [
    'src/contexts/lines/application/commands/handlers/create-line.handler.ts#CreateLineHandler.execute',
  ],
  histories: {
    arbitrary: repeatingARoute,
    runs: 12,
    fixedSeeds: [],
  },
  timeout: TIMEOUT,
  ...judgedBy<Draft, number>(
    async (draft) => (await (await opened(LINES)).create(draft.body)).status,
    [
      {
        law: 'a line that writes a route twice is refused',
        holds: (status) => status === 422,
        broken: { shows: () => 201 },
      },
    ],
  ),
});
