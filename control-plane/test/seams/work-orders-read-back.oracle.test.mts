// The order of a run or a trial, kept with its record and read back when a server gets to it.
//
//   an order whose checkout names no branch       // → the same order, with no branch
//   one kept before orders named a store          // → Spotlight's own archives
//   one whose briefing is no text any more        // → refused
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { RunSpecShape } from '@runs/application/contracts/run-spec.contract';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  isJsonArray,
  isJsonObject,
  isJsonValue,
  type JsonObject,
  type JsonValue,
} from '@shared-kernel/domain/json-value';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import type { TrialOrdering } from '@work/application/ports/station-trials.port';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';

import { noting, saying, seen } from './histories';

// Every part an order can have, each with a value of its own, so that none can stand in for another.
const SPEC: RunSpecShape = {
  checkouts: [
    {
      remote: 'spotlight:repository',
      repository: 'acme/api',
      path: 'api',
      branch: 'task/queue',
      base: 'develop',
      ref: 'refs/pull/5/head',
      diffOf: 'commits',
      setup: 'npm ci',
    },
  ],
  command: {
    executable: 'claude-agent-acp',
    args: ['--verbose', '--fast'],
    protocol: 'acp/1',
    env: { TRACEPARENT: '00-1-2-01', EMPTY: '' },
    sessionOptions: [{ id: 'model', value: 'opus', optional: true }],
    priceProbe: ['claude', 'price'],
  },
  briefing: 'Fix the “queue”.\n\tNow.',
  handover: {
    options: ['Review', 'Done'],
    resumeOptions: ['Resume'],
    noteLimit: 4_000,
    owesPullRequest: true,
  },
  resume: { sessionId: 'session_1', resumeSession: true, followUp: 'Go on.' },
  skills: [{ path: 'skills/queue/SKILL.md', text: 'How queues work' }],
  skillHomes: ['.claude/skills', '.codex/skills'],
  manifest: [
    {
      name: 'sentry.get-issue',
      description: 'Reads an issue',
      inputs: [
        {
          name: 'issue',
          schema: { type: 'string', enum: ['a', null, 1] },
          description: 'Which issue',
          required: true,
          defaulted: false,
          stdin: false,
        },
      ],
      approval: { because: 'It costs money' },
      integration: 'sentry',
      output: { said: ['before'] },
      readOnly: true,
      standIn: true,
    },
  ],
  catalog: ['catalog.lint'],
  attachments: [{ id: 'file_1', path: 'files/screen.png' }],
  diffs: false,
  check: 'npm run check',
  startingPoint: true,
  harnessSetup: {
    files: [{ path: 'settings.json', text: '{}' }],
    session: { mode: { deep: [1, 'two', null] } },
    mcpServers: [
      {
        name: 'spotlight',
        command: 'spotlight',
        args: ['mcp'],
        env: [{ name: 'RUN', value: 'one' }],
      },
    ],
    askKinds: ['fetch'],
  },
  settingFiles: ['.claude/settings.json'],
  injectedSecrets: ['NPM_TOKEN'],
  sandboxEnv: [{ variable: 'TOKEN', secret: 'API_TOKEN' }],
  agentCommands: ['handover'],
};

const PLACEMENT: RunOrderContract['placement'] = {
  labelGroups: [['linux', 'big'], ['gpu']],
  image: 'ghcr.io/acme/image:1',
  workingCopies: { kind: 'store', store: 'pando-eu' },
  storeFollows: 'line',
};

const RUN: RunOrderContract = {
  runId: 'run_1',
  workspaceId: 'ws_1',
  harness: 'claude-code',
  priority: 3,
  placement: PLACEMENT,
  spec: SPEC,
  requester: {
    owner: 'work',
    kind: 'task',
    id: 'task_1',
    token: '2',
    team: 'team_1',
  },
  policy: {
    holdsTurn: true,
    gated: false,
    actsBeyondItself: true,
    asks: 'requester',
    listed: false,
    exclusive: true,
    waitsOutHolds: true,
  },
  workingCopy: {
    key: 'work/task-task_1',
    rejoinable: true,
    restores: 'always',
  },
  restore: { archive: 'archive_1' },
  extensions: { replay: { archive: 'archive_2', after: [null, 1.5] } },
  tags: { taskId: 'task_1', other: 'tag' },
  line: 'line_1',
  refusal: [{ description: 'GitHub is not connected' }],
};

const AS_OF = new Date('2026-12-26T09:00:00.000Z');

const TRIAL: Extract<TrialOrdering, { outcome: 'ordered' }> = {
  outcome: 'ordered',
  order: {
    runId: 'run_1',
    workspaceId: 'ws_1',
    team: 'team_1',
    harness: 'codex',
    priority: 9,
    placement: PLACEMENT,
    spec: SPEC,
    restore: { archive: 'archive_1' },
    refusal: [{ description: 'No profile' }],
  },
  fingerprint: 'f1',
  checkouts: [
    {
      path: 'api',
      repository: 'acme/api',
      commit: 'a'.repeat(40),
      base: 'b'.repeat(40),
    },
  ],
  movesOnAfter: ['spec'],
  blockedTools: ['pull-request'],
  asOf: AS_OF,
};

type Kind = 'run' | 'trial';

// ---- Its parts, by their names ----

type Path = readonly (string | number)[];

const plain = (value: unknown): JsonValue => {
  const read: unknown = JSON.parse(JSON.stringify(value));

  if (!isJsonValue(read)) {
    throw new Error('an order is json');
  }

  return read;
};

const { outcome: _outcome, asOf: _asOf, ...KEPT_OF_A_TRIAL } = TRIAL;

const WHOLE: Readonly<Record<Kind, JsonValue>> = {
  run: plain(RUN),
  trial: plain(KEPT_OF_A_TRIAL),
};

const pathsIn = (value: JsonValue, at: Path = []): readonly Path[] => {
  const inner: readonly (readonly [string | number, JsonValue])[] = isJsonArray(
    value,
  )
    ? value.map((each, index) => [index, each] as const)
    : isJsonObject(value)
      ? Object.entries(value)
      : [];

  return inner.flatMap(([key, each]) => [
    [...at, key],
    ...pathsIn(each, [...at, key]),
  ]);
};

// Written without the places in a list: `spec.checkouts.branch`. A trial has the same parts inside its order.
const nameOf = (path: Path): string =>
  path
    .filter((each) => typeof each === 'string')
    .join('.')
    .replace(/^order\./, '');

const changed = (
  value: JsonValue,
  [key, ...rest]: Path,
  into: JsonValue | undefined,
): JsonValue => {
  const next = (inner: JsonValue): JsonValue[] => {
    const now = rest.length === 0 ? into : changed(inner, rest, into);

    return now === undefined ? [] : [now];
  };

  if (isJsonArray(value)) {
    return value.flatMap((each, index) =>
      index === key ? next(each) : [each],
    );
  }

  return isJsonObject(value)
    ? Object.fromEntries(
        Object.entries(value).flatMap(([name, each]) =>
          name === key
            ? next(each).map((now) => [name, now] as const)
            : [[name, each] as const],
        ),
      )
    : value;
};

const valueAt = (value: JsonValue, path: Path): JsonValue =>
  path.reduce<JsonValue>(
    (inner, key) =>
      (isJsonArray(inner)
        ? inner[Number(key)]
        : isJsonObject(inner)
          ? inner[key]
          : null) ?? null,
    value,
  );

// ---- What the rules say ----

// What an order need not have. It is read back without it.
const OPTIONAL = new Set([
  'spec.checkouts',
  'spec.checkouts.repository',
  'spec.checkouts.path',
  'spec.checkouts.branch',
  'spec.checkouts.base',
  'spec.checkouts.ref',
  'spec.checkouts.diffOf',
  'spec.checkouts.setup',
  'spec.command.protocol',
  'spec.command.env',
  'spec.command.env.TRACEPARENT',
  'spec.command.env.EMPTY',
  'spec.command.sessionOptions',
  'spec.command.sessionOptions.optional',
  'spec.command.priceProbe',
  'spec.handover.resumeOptions',
  'spec.handover.owesPullRequest',
  'spec.resume.sessionId',
  'spec.resume.resumeSession',
  'spec.resume.followUp',
  'spec.skills',
  'spec.skillHomes',
  'spec.manifest',
  'spec.manifest.inputs.description',
  'spec.manifest.integration',
  'spec.manifest.output',
  'spec.manifest.readOnly',
  'spec.manifest.standIn',
  'spec.catalog',
  'spec.attachments',
  'spec.diffs',
  'spec.check',
  'spec.startingPoint',
  'spec.harnessSetup',
  'spec.harnessSetup.session',
  'spec.settingFiles',
  'spec.injectedSecrets',
  'spec.sandboxEnv',
  'spec.agentCommands',
  'tags.taskId',
  'tags.other',
  'checkouts.base',
]);

// What orders had from some day on, and what one from before means.
const LATER: ReadonlyMap<string, JsonValue> = new Map<string, JsonValue>([
  ['placement.workingCopies', { kind: 'spotlight' }],
  ['placement.storeFollows', null],
  ['policy.waitsOutHolds', false],
  ['blockedTools', []],
]);

// Json of any shape, which is read back as it is.
const ANYTHING =
  /^(?:extensions|spec\.manifest\.inputs\.schema|spec\.manifest\.output|spec\.harnessSetup\.session)\./;

// A word out of a few.
const WORDS = new Set([
  'placement.workingCopies.kind',
  'placement.storeFollows',
  'policy.asks',
  'workingCopy.restores',
  'spec.command.protocol',
  'spec.checkouts.diffOf',
]);

// These say something only when they are true.
const MARKS = new Set(['spec.manifest.readOnly', 'spec.manifest.standIn']);

type Harm = 'another type' | 'an unknown word';

interface History {
  readonly kind: Kind;
  readonly without: readonly Path[];
  readonly harmed: { readonly at: Path; readonly by: Harm } | null;
}

const harmedAs = (value: JsonValue, by: Harm): JsonValue =>
  by === 'another type' && typeof value === 'string' ? 7 : 'unknown';

const keptAs = ({ kind, without, harmed }: History): JsonValue => {
  const less = without.reduce<JsonValue>(
    (order, path) => changed(order, path, undefined),
    WHOLE[kind],
  );

  return harmed
    ? changed(less, harmed.at, harmedAs(valueAt(less, harmed.at), harmed.by))
    : less;
};

const REFUSED = 'refused';

const readBy = (history: History): JsonValue => {
  const { kind, without, harmed } = history;

  if (harmed && !ANYTHING.test(nameOf(harmed.at))) {
    return REFUSED;
  }

  if (
    without.some((path) => {
      const name = nameOf(path);

      return !OPTIONAL.has(name) && !LATER.has(name) && !ANYTHING.test(name);
    })
  ) {
    return REFUSED;
  }

  const older = without.filter((path) => LATER.has(nameOf(path)));

  return older.reduce<JsonValue>(
    (order, path) => changed(order, path, LATER.get(nameOf(path)) ?? null),
    keptAs({
      kind,
      without: without.filter((path) => !older.includes(path)),
      harmed,
    }),
  );
};

// ---- What happens to it ----

const KINDS = ['run', 'trial'] as const;

const partsOf = (kind: Kind): readonly Path[] => pathsIn(WHOLE[kind]);

const named = (path: Path): boolean =>
  typeof path[path.length - 1] === 'string';

const pairs = <T,>(items: readonly T[]): (readonly [T, T])[] =>
  items.flatMap((one, at) =>
    items.slice(at + 1).map((other) => [one, other] as const),
  );

const inside = (one: Path, other: Path): boolean =>
  one.every((each, at) => other[at] === each);

const historiesOf = (kind: Kind): readonly History[] => {
  const parts = partsOf(kind);
  const goes = parts.filter((path) => {
    const name = nameOf(path);

    return named(path) && (OPTIONAL.has(name) || LATER.has(name));
  });

  return [
    { kind, without: [], harmed: null },
    ...parts
      .filter(named)
      .map((path): History => ({ kind, without: [path], harmed: null })),
    ...pairs(goes)
      .filter(([one, other]) => !inside(one, other) && !inside(other, one))
      .map((without): History => ({ kind, without, harmed: null })),
    ...parts
      .filter((path) => !MARKS.has(nameOf(path)))
      .flatMap((at): readonly History[] => [
        { kind, without: [], harmed: { at, by: 'another type' } },
        ...(WORDS.has(nameOf(at))
          ? [
              {
                kind,
                without: [],
                harmed: { at, by: 'an unknown word' as const },
              },
            ]
          : []),
      ]),
  ];
};

// Postgres keeps the parts of a jsonb in an order of its own.
const shuffled = (value: JsonValue): JsonValue =>
  isJsonArray(value)
    ? value.map(shuffled)
    : isJsonObject(value)
      ? Object.fromEntries(
          Object.entries(value)
            .reverse()
            .map(([key, each]) => [key, shuffled(each)]),
        )
      : value;

const objectOf = (value: JsonValue): JsonObject => {
  if (!isJsonObject(value)) {
    throw new Error('an order is an object');
  }

  return value;
};

const sorted = (value: JsonValue): JsonValue =>
  isJsonArray(value)
    ? value.map(sorted)
    : isJsonObject(value)
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([one], [other]) => (one < other ? -1 : 1))
            .map(([key, each]) => [key, sorted(each)]),
        )
      : value;

oracleProperty({
  id: 'work-orders-read-back',
  law: {
    statement:
      'The order of a run or a trial is read back with every part it was given, and without those it was not. One that was kept before orders had a part means what it meant then. One that misses a part each order has, or whose part is not what it should be, is refused.',
    authority:
      "run-orders.mapper.spec.ts: 'reads back the store an order sends its run to', 'reads back the repository of each checkout, so the run keeps its line’s warm setup', 'reads back where the store of an order’s run comes from' and 'sends the run of an order stored before lines named stores to Spotlight’s archives'. run-orders.mapper.ts, at policyOf: 'An order written before R11-P3-4 does not say; it waits out no limit', and at unreadable: 'has an order whose … no longer reads'. That a trial kept before orders named blocked tools blocked none is the code's own.",
    limits:
      'One order with every part, less one or two of them, or with one part harmed. The keys of the harness are not among the parts: Work never orders them, and the runs add them. A harmed mark of a tool, that it only reads or that a stand-in answers it, is read as no mark, not refused. The text of a part is not judged, only its type.',
  },
  owns: [
    'src/contexts/work/application/mappers/run-orders.mapper.ts#RunOrdersMapper.toDispatchOrder',
    'src/contexts/work/application/mappers/run-orders.mapper.ts#RunOrdersMapper.toRunOrder',
    'src/contexts/work/application/mappers/run-orders.mapper.ts#RunOrdersMapper.fromTrialOrdering',
    'src/contexts/work/application/mappers/run-orders.mapper.ts#RunOrdersMapper.toTrialOrdering',
    'src/contexts/work/application/mappers/run-orders.mapper.ts#RunOrdersMapper.blockedToolsOf',
  ],
  histories: KINDS.flatMap(historiesOf),
  label: ({ kind, without, harmed }) =>
    [
      `the order of a ${kind}`,
      ...without.map((path) => `without ${path.join('.')}`),
      ...(harmed ? [`${harmed.at.join('.')} is ${harmed.by}`] : []),
    ].join(', '),
  resolve: (history) => history,
  model: (history) => sorted(readBy(history)),
  driver: noting((history, observe) => {
    const { kind, without, harmed } = history;
    const given =
      kind === 'run'
        ? RunOrdersMapper.toDispatchOrder(RUN)
        : RunOrdersMapper.fromTrialOrdering(TRIAL);
    const kept = [
      ...without.map((path) => [path, undefined] as const),
      ...(harmed
        ? [
            [
              harmed.at,
              harmedAs(valueAt(plain(given.snapshot), harmed.at), harmed.by),
            ] as const,
          ]
        : []),
    ].reduce<JsonValue>(
      (order, [path, into]) => changed(order, path, into),
      plain(given.snapshot),
    );
    const order = DispatchOrder.of({
      kind,
      runId: given.runId,
      snapshot: objectOf(shuffled(kept)),
    });
    let read: JsonValue = REFUSED;

    try {
      if (kind === 'run') {
        read = plain(RunOrdersMapper.toRunOrder(order));
      } else {
        const { outcome, asOf, ...rest } = RunOrdersMapper.toTrialOrdering(
          order,
          AS_OF,
        );

        observe('trial', { outcome, asOf: asOf?.toISOString() });
        read = plain(rest);
      }
    } catch (error) {
      if (!(error instanceof InconsistentStateError)) {
        throw error;
      }
    }

    observe('read', sorted(read));
  }),
  check: ({ kind }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'read',
      'every part, and no other',
      seen(observations, 'read'),
      expected,
    ) ??
    (kind === 'trial' && expected !== REFUSED
      ? differs(
          'trial',
          'it is ordered as of the time it is given',
          seen(observations, 'trial'),
          { outcome: 'ordered', asOf: AS_OF.toISOString() },
        )
      : null) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a whole order is refused',
      law: 'every part, and no other',
      history: { enumerated: 0 },
      corrupt: saying('read', REFUSED),
    },
  ],
});
