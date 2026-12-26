// The record of a run or a trial, stored and read back at every point of its life.
//
//   a task's run that failed, is stored, then its task lets go of it
//   // → superseded once, as if it had never been stored
//   a row that is both refused and enqueued   // → refused
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  isJsonObject,
  type JsonObject,
  type JsonValue,
} from '@shared-kernel/domain/json-value';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { DispatchEnded } from '@work/domain/events/dispatch-ended.event';
import { DispatchSuperseded } from '@work/domain/events/dispatch-superseded.event';
import { InvalidDispatchTransitionError } from '@work/domain/exceptions/invalid-dispatch-transition.error';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import {
  DispatchEnding,
  type DispatchEndingParts,
} from '@work/domain/value-objects/dispatch-ending.vo';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import type { DispatchSubject } from '@work/domain/value-objects/dispatch-subject';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';

import { type DispatchRow, DispatchesInMemory } from './dispatches-in-memory';
import { noting, saying, seen, upToFourSteps } from './histories';

// ---- What a record can hold ----

const KINDS = [
  'a run of a task',
  'a run a person drives',
  'a run of a chat',
  'a trial',
] as const;

type Kind = (typeof KINDS)[number];

const PARTS = [
  'team',
  'briefed task',
  'briefing',
  'memories',
  'config',
  'variant',
  'repositories',
  'marks',
  'time',
  'trial repositories',
  'follow-up',
] as const;

type Part = (typeof PARTS)[number];

const OF_ANY: readonly Part[] = ['team', 'briefing', 'memories'];

const PARTS_OF: Readonly<Record<Kind, readonly Part[]>> = {
  'a run of a task': [
    ...OF_ANY,
    'briefed task',
    'config',
    'variant',
    'repositories',
    'marks',
  ],
  'a run a person drives': [...OF_ANY, 'config', 'marks'],
  'a run of a chat': OF_ANY,
  'a trial': [
    ...OF_ANY,
    'briefed task',
    'config',
    'time',
    'trial repositories',
    'follow-up',
  ],
};

const STEPS = [
  'its run is made',
  'the runs refuse it',
  'it is let go of',
  'its run completes',
  'its run fails',
  'its run is cancelled',
  'the marks change',
  'the marks go',
] as const;

type Step = (typeof STEPS)[number];

// What each part is, as anybody would write it down.
const FILE = {
  id: 'file_1',
  name: 'screen.png',
  contentType: 'image/png',
  size: 12,
};

const BRIEFED = {
  stationId: 'station_1',
  title: 'Fix the “queue”',
  description: 'It stalls.\n',
  reviewing: 'acme/web',
  attachments: [FILE],
  notes: [
    {
      station: 'Build',
      body: 'Done',
      attachments: [{ ...FILE, id: 'file_2' }],
    },
    { station: null, body: '', attachments: [] },
  ],
  openReviewComments: [
    { at: 1, place: 'api/queue.ts:4', body: 'Why?' },
    { at: 0, place: null, body: 'And this?' },
  ],
  decisions: [
    {
      kind: 'design',
      title: 'One queue',
      why: 'It is simple',
      paths: ['api'],
      disputes: ['Is it?'],
    },
  ],
  reviewsAgain: true,
};

const CONFIG = {
  prompt: 'Build it.',
  harness: 'claude-code',
  model: 'opus',
  effort: 'high',
  profile: { key: 'fast', settings: { a: [1, null], b: { c: 'd' } } },
  image: 'ghcr.io/acme/image:1',
  repositories: [
    { name: 'acme/api', setup: 'npm ci' },
    { name: 'acme/web', setup: null },
  ],
  skills: [{ key: 'queues', hash: 'h1' }],
  tools: ['github.review'],
  decisions: true,
  memories: true,
  memoryFiles: [{ key: 'queues', digest: 'd1' }],
  judge: { rubricHash: 'r1' },
};

const FINGERPRINT = 'f'.repeat(64);

const MEMORIES = {
  briefed: [
    { id: 'memory_2', key: 'queues' },
    { id: 'memory_1', key: 'api' },
  ],
  omitted: [{ id: 'memory_3', key: 'web' }],
};

const SNAPSHOT: JsonObject = {
  runId: 'run_1',
  spec: { briefing: 'Fix the “queue”.', none: null, list: [1, [true]] },
};

const LISTED = 'github.review';
const MARKED = 'sentry.get-issue';
const NEWLY_MARKED = 'sentry.list-issues';

const BEGAN = Date.parse('2026-12-26T10:00:00.123Z');
const minute = (at: number): Date => new Date(BEGAN + at * 60_000);
const AS_OF = new Date('2026-12-20T08:00:00.456Z');

interface Written {
  readonly kind: Kind;
  readonly parts: readonly Part[];
}

// ---- What the rules say ----

interface Life {
  readonly stage: 'ordered' | 'enqueued' | 'refused';
  readonly marks: readonly string[];
  readonly letGoAt: number | null;
  readonly ended: {
    readonly at: number;
    readonly how: 'completed' | 'failed' | 'cancelled';
  } | null;
  readonly superseded: boolean;
  readonly saves: number;
  readonly tells: readonly string[];
  readonly cannot: readonly number[];
}

const drivenByLine = (kind: Kind): boolean => kind !== 'a run a person drives';

const begun = ({ kind, parts }: Written): Life => ({
  stage: 'ordered',
  marks: parts.includes('marks') ? [MARKED] : [],
  letGoAt: null,
  ended: null,
  superseded: false,
  saves: 0,
  tells: kind === 'a trial' ? [] : ['dispatch.ordered'],
  cannot: [],
});

const telling = (life: Life, ...tells: readonly string[]): Life => ({
  ...life,
  tells: [...life.tells, ...tells],
});

// A run that failed and whose task let go of it, in either order. A refused one never ran.
const superseding = (life: Life, kind: Kind): Life => {
  const { letGoAt, ended } = life;

  return !life.superseded &&
    (kind === 'a run of a task' || kind === 'a run a person drives') &&
    life.stage !== 'refused' &&
    letGoAt !== null &&
    ended?.how === 'failed'
    ? telling(
        { ...life, superseded: true },
        `dispatch.superseded ${minute(Math.max(letGoAt, ended.at)).toISOString()}`,
      )
    : life;
};

const ENDS = {
  'its run completes': 'completed',
  'its run fails': 'failed',
  'its run is cancelled': 'cancelled',
} as const;

const lived = (
  life: Life,
  step: Step,
  at: number,
  { kind, parts }: Written,
): Life => {
  const trial = kind === 'a trial';
  const cannot = { ...life, cannot: [...life.cannot, at] };
  const saved = { ...life, saves: life.saves + 1 };

  switch (step) {
    case 'its run is made':
      if (trial || life.stage === 'refused') {
        return cannot;
      }

      return life.stage === 'enqueued'
        ? saved
        : telling(
            { ...saved, stage: 'enqueued' },
            ...(parts.includes('memories') ? ['dispatch.briefed'] : []),
          );
    case 'the runs refuse it':
      if (life.stage === 'refused') {
        return saved;
      }

      return life.stage === 'enqueued' || life.ended
        ? cannot
        : telling(
            { ...saved, stage: 'refused' },
            ...(trial ? [] : ['dispatch.refused']),
          );
    case 'it is let go of':
      return life.letGoAt === null
        ? superseding({ ...saved, letGoAt: at }, kind)
        : saved;
    case 'its run completes':
    case 'its run fails':
    case 'its run is cancelled':
      return life.ended
        ? saved
        : superseding(
            telling(
              { ...saved, ended: { at, how: ENDS[step] } },
              ...(trial
                ? []
                : [
                    `dispatch.ended ${drivenByLine(kind) ? 'and hands over' : 'and keeps it'}`,
                  ]),
            ),
            kind,
          );
    case 'the marks change':
    case 'the marks go':
      if (kind !== 'a run of a task' && kind !== 'a run a person drives') {
        return saved;
      }

      return {
        ...saved,
        marks:
          step === 'the marks go'
            ? []
            : parts.includes('config')
              ? [NEWLY_MARKED]
              : [NEWLY_MARKED, LISTED],
      };
  }
};

const livedThrough = (written: Written, steps: readonly Step[]): Life =>
  steps.reduce(
    (life, step, at) => lived(life, step, at + 1, written),
    begun(written),
  );

const ENDINGS = {
  completed: { outcome: 'completed', failure: null, stopped: false },
  failed: { outcome: 'failed', failure: 'exited', stopped: false },
  cancelled: { outcome: 'cancelled', failure: 'cancelled', stopped: true },
} as const;

const TASK = { taskId: 'task_1', stationId: 'station_1' };

// The whole record, as it was given and as it lived.
const told = ({ kind, parts }: Written, life: Life): JsonValue => {
  const has = (part: Part): boolean => parts.includes(part);
  const subject: Readonly<Record<Kind, JsonObject>> = {
    'a run of a task': { kind: 'task', ...TASK, revision: 2, driver: 'line' },
    'a run a person drives': {
      kind: 'task',
      ...TASK,
      revision: 2,
      driver: 'person',
    },
    'a run of a chat': { kind: 'chat', chatId: 'chat_1' },
    'a trial': {
      kind: 'trial',
      ...TASK,
      basedOn: 'run_0',
      asOf: has('time') ? AS_OF.toISOString() : null,
      repositories: has('trial repositories')
        ? [
            { path: 'api', repository: 'acme/api' },
            { path: 'web', repository: 'acme/web' },
          ]
        : [],
      followUp: has('follow-up') ? 'sent-back' : null,
    },
  };

  return {
    id: 'run_1',
    workspace: 'ws_1',
    team: has('team') ? 'team_1' : null,
    subject: subject[kind],
    briefedTask: has('briefed task') ? BRIEFED : null,
    briefing: has('briefing') ? 'Fix the “queue”.\n' : null,
    memories: has('memories') ? MEMORIES : { briefed: [], omitted: [] },
    config: has('config') ? CONFIG : null,
    fingerprint: has('config') ? FINGERPRINT : null,
    variant: has('variant') ? { id: 'variant_1', arm: 'variant' } : null,
    repositories: has('repositories') ? ['acme/web', 'acme/api'] : [],
    marks: [...life.marks],
    orderedAt: minute(0).toISOString(),
    stage: life.stage,
    because: life.stage === 'refused' ? 'order-refused' : null,
    order: life.stage === 'ordered' ? SNAPSHOT : null,
    letGoAt: life.letGoAt === null ? null : minute(life.letGoAt).toISOString(),
    ending: life.ended
      ? {
          endedAt: minute(life.ended.at).toISOString(),
          ...ENDINGS[life.ended.how],
        }
      : null,
    superseded: life.superseded,
    version: life.saves,
  };
};

// ---- Rows that others left ----

interface Row {
  readonly of: Kind;
  // The run was made before.
  readonly made?: true;
  readonly change: DispatchRow;
}

const TASKS = 'a run of a task';
const CHATS = 'a run of a chat';
const TRIALS = 'a trial';

const { memoryFiles: _files, ...CONFIG_OF_BEFORE } = CONFIG;
const { reviewsAgain: _again, ...BRIEFED_BEFORE } = BRIEFED;

// Kept before there was such a part, and what it means now.
const OLDER = {
  'a config from before stations read memory files': {
    of: TASKS,
    change: { stationConfig: CONFIG_OF_BEFORE },
    means: { config: { ...CONFIG, memoryFiles: [] } },
  },
  'a task briefed before runs reviewed again': {
    of: TASKS,
    change: { briefedTask: BRIEFED_BEFORE },
    means: { briefedTask: { ...BRIEFED, reviewsAgain: false } },
  },
} satisfies Readonly<Record<string, Row & { readonly means: JsonObject }>>;

const DAMAGED = {
  'refused and enqueued': {
    of: TASKS,
    made: true,
    change: { refused: 'withdrawn' },
  },
  'refused, with its order': { of: TASKS, change: { refused: 'withdrawn' } },
  'enqueued, with its order': { of: TASKS, change: { enqueued: true } },
  'waiting without an order': { of: TASKS, change: { order: null } },
  'a trial without an order': { of: TRIALS, change: { order: null } },
  'a trial that was enqueued': {
    of: TRIALS,
    change: { enqueued: true, order: null },
  },
  'of no task': { of: TASKS, change: { taskId: null } },
  'of no revision': { of: TASKS, change: { taskRevision: null } },
  'at no station': { of: TASKS, change: { stationId: null } },
  'of no chat': { of: CHATS, change: { chatId: null } },
  'a trial of no run': { of: TRIALS, change: { basedOnRunId: null } },
  'a trial of no task': { of: TRIALS, change: { taskId: null } },
  'a trial at no station': { of: TRIALS, change: { stationId: null } },
  'a trial of no config': {
    of: TRIALS,
    change: { stationConfig: null, stationFingerprint: null },
  },
  'a config without its fingerprint': {
    of: TASKS,
    change: { stationFingerprint: null },
  },
  'a fingerprint without its config': {
    of: TASKS,
    change: { stationConfig: null },
  },
  'a fingerprint that is none': {
    of: TASKS,
    change: { stationFingerprint: 'f1' },
  },
  'a config without a harness': {
    of: TASKS,
    change: { stationConfig: { ...CONFIG, harness: ' ' } },
  },
  'a chat with a config': {
    of: CHATS,
    change: { stationConfig: CONFIG, stationFingerprint: FINGERPRINT },
  },
  'a chat with repositories': {
    of: CHATS,
    change: { repositories: ['acme/api'] },
  },
  'a trial with repositories of a task': {
    of: TRIALS,
    change: { repositories: ['acme/api'] },
  },
  'a repository twice': {
    of: TASKS,
    change: { repositories: ['acme/api', 'acme/api'] },
  },
  'a chat with marked tools': {
    of: CHATS,
    change: { toolsOnMarks: [MARKED] },
  },
  'a marked tool twice': {
    of: TASKS,
    change: { toolsOnMarks: [MARKED, MARKED] },
  },
  'a marked tool that its config lists': {
    of: TASKS,
    change: { toolsOnMarks: [LISTED] },
  },
  'a trial of a variant': {
    of: TRIALS,
    change: { variantId: 'variant_1', variantArm: 'live' },
  },
  'a variant of no config': {
    of: TASKS,
    change: { stationConfig: null, stationFingerprint: null },
  },
  'a task briefed at another station': {
    of: TASKS,
    change: { briefedTask: { ...BRIEFED, stationId: 'station_2' } },
  },
  'a memory briefed twice': {
    of: TASKS,
    change: {
      briefedMemories: { briefed: MEMORIES.briefed, omitted: MEMORIES.briefed },
    },
  },
  'an unknown failure': {
    of: TASKS,
    made: true,
    change: { endedAt: minute(1), outcome: 'failed', failure: 'bored' },
  },
  'superseded, though its task holds it': {
    of: TASKS,
    made: true,
    change: {
      endedAt: minute(1),
      outcome: 'failed',
      failure: 'exited',
      superseded: true,
    },
  },
  'superseded, though it did not fail': {
    of: TASKS,
    made: true,
    change: {
      detachedAt: minute(1),
      endedAt: minute(1),
      outcome: 'completed',
      superseded: true,
    },
  },
  'a chat that is superseded': {
    of: CHATS,
    made: true,
    change: {
      detachedAt: minute(1),
      endedAt: minute(1),
      outcome: 'failed',
      failure: 'exited',
      superseded: true,
    },
  },
  'a version below none': { of: TASKS, change: { version: -1 } },
} satisfies Readonly<Record<string, Row>>;

// ---- What happens ----

type History = Written & {
  readonly steps: readonly Step[];
  readonly older?: keyof typeof OLDER;
  readonly damaged?: keyof typeof DAMAGED;
};

const choices = <T,>(items: readonly T[]): (readonly T[])[] =>
  items.reduce<(readonly T[])[]>(
    (all, item) => [...all, ...all.map((chosen) => [...chosen, item])],
    [[]],
  );

const possible = ({ kind, parts }: Written): boolean =>
  parts.includes('config') ||
  (kind !== 'a trial' && !parts.includes('variant'));

const whole = (kind: Kind): Written => ({ kind, parts: PARTS_OF[kind] });

const ONCE: readonly (readonly Step[])[] = [[], ['its run is made']];

const keysOf = <Key extends string>(
  of: Readonly<Record<Key, unknown>>,
): readonly Key[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- these are its keys
  Object.keys(of) as Key[];

const HISTORIES: readonly History[] = [
  ...KINDS.flatMap((kind) =>
    choices(PARTS_OF[kind])
      .map((parts): Written => ({ kind, parts }))
      .filter(possible)
      .flatMap((written) => ONCE.map((steps) => ({ ...written, steps }))),
  ),
  ...KINDS.flatMap((kind) =>
    upToFourSteps(STEPS, begun(whole(kind)), (life, step) => {
      const { saves: _saves, ...next } = lived(life, step, 1, whole(kind));

      return { ...next, cannot: life.cannot, saves: life.saves };
    }).map((steps): History => ({ ...whole(kind), steps })),
  ),
  ...keysOf(OLDER).map((older): History => ({
    ...whole(OLDER[older].of),
    steps: [],
    older,
  })),
  ...keysOf(DAMAGED).map((damaged): History => {
    const row: Row = DAMAGED[damaged];

    return {
      ...whole(row.of),
      steps: row.made ? ['its run is made'] : [],
      damaged,
    };
  }),
];

const REFUSED = 'refused';

const expectedOf = (history: History): Told => {
  const life = livedThrough(history, history.steps);

  return {
    record: history.damaged
      ? REFUSED
      : {
          ...objectOf(told(history, life)),
          ...(history.older ? OLDER[history.older].means : {}),
        },
    tells: life.tells,
    cannot: life.cannot,
  };
};

interface Told {
  readonly record: JsonValue;
  readonly tells: readonly string[];
  readonly cannot: readonly number[];
}

const objectOf = (value: JsonValue): JsonObject => {
  if (!isJsonObject(value)) {
    throw new Error('a record is an object');
  }

  return value;
};

// ---- What does happen ----

const RUN = RunId.of('run_1');

const subjectOf = ({ kind, parts }: Written): DispatchSubject => {
  const taskId = TaskId.of('task_1');
  const stationId = StationId.of('station_1');

  switch (kind) {
    case 'a run of a task':
    case 'a run a person drives':
      return {
        kind: 'task',
        taskId,
        revision: TaskRevision.of(2),
        stationId,
        driver: kind === 'a run of a task' ? 'line' : 'person',
      };
    case 'a run of a chat':
      return { kind: 'chat', chatId: ChatId.of('chat_1') };
    case 'a trial':
      return {
        kind: 'trial',
        basedOn: RunId.of('run_0'),
        taskId,
        stationId,
        asOf: parts.includes('time') ? AS_OF : null,
        repositories: parts.includes('trial repositories')
          ? [
              { path: 'api', repository: Repository.of('acme/api') },
              { path: 'web', repository: Repository.of('acme/web') },
            ]
          : [],
        followUp: parts.includes('follow-up') ? 'sent-back' : null,
      };
  }
};

const orderedAs = (written: Written): Dispatch => {
  const has = (part: Part): boolean => written.parts.includes(part);
  const trial = written.kind === 'a trial';
  const ordering = {
    id: RUN,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: has('team') ? TeamId.of('team_1') : null,
    subject: subjectOf(written),
    briefedTask: has('briefed task') ? BriefedTask.rehydrate(BRIEFED) : null,
    briefing: has('briefing') ? 'Fix the “queue”.\n' : null,
    ...(has('memories')
      ? { briefedMemories: BriefedMemories.of(MEMORIES) }
      : {}),
    configuredAs: has('config')
      ? StationConfig.rehydrate(CONFIG, FINGERPRINT)
      : null,
    variant: has('variant')
      ? { id: 'variant_1', arm: 'variant' as const }
      : null,
    repositories: has('repositories')
      ? [Repository.of('acme/web'), Repository.of('acme/api')]
      : [],
    toolsOnMarks: has('marks') ? [Tool.of(MARKED)] : [],
    order: DispatchOrder.of({
      kind: trial ? 'trial' : 'run',
      runId: RUN,
      snapshot: SNAPSHOT,
    }),
    now: minute(0),
  };

  return trial ? Dispatch.trialOrdered(ordering) : Dispatch.ordered(ordering);
};

const stepped = (record: Dispatch, step: Step, at: Date): Dispatch => {
  const ends = (ending: Omit<DispatchEndingParts, 'endedAt'>): Dispatch =>
    record.ended(DispatchEnding.of({ endedAt: at, ...ending }), true);

  switch (step) {
    case 'its run is made':
      return record.enqueuedAsRun();
    case 'the runs refuse it':
      return record.refusedFor('order-refused');
    case 'it is let go of':
      return record.detached(at);
    case 'its run completes':
    case 'its run fails':
    case 'its run is cancelled':
      return ends(ENDINGS[ENDS[step]]);
    case 'the marks change':
      return record.withToolsOnMarks(
        [NEWLY_MARKED, LISTED, NEWLY_MARKED].map((each) => Tool.of(each)),
      ).dispatch;
    case 'the marks go':
      return record.withToolsOnMarks([]).dispatch;
  }
};

const shown = (record: Dispatch): unknown => {
  const { subject, ending } = record;
  const plainSubject = (): unknown => {
    switch (subject.kind) {
      case 'task':
        return {
          ...subject,
          taskId: subject.taskId.value,
          stationId: subject.stationId.value,
          revision: subject.revision.value,
        };
      case 'chat':
        return { ...subject, chatId: subject.chatId.value };
      case 'trial':
        return {
          ...subject,
          taskId: subject.taskId.value,
          stationId: subject.stationId.value,
          basedOn: subject.basedOn.value,
          repositories: subject.repositories.map(({ path, repository }) => ({
            path,
            repository: repository.value,
          })),
        };
    }
  };

  return JSON.parse(
    JSON.stringify({
      id: record.id.value,
      workspace: record.workspaceId.value,
      team: record.teamId?.value ?? null,
      subject: plainSubject(),
      briefedTask: record.briefedTask?.parts ?? null,
      briefing: record.briefing,
      memories: record.briefedMemories.value,
      config: record.configuredAs?.parts ?? null,
      fingerprint: record.configuredAs?.fingerprint ?? null,
      variant: record.variant,
      repositories: record.repositories.map((each) => each.value),
      marks: record.toolsOnMarks.map((each) => each.value),
      orderedAt: record.orderedAt,
      stage: record.status,
      because: record.refusedBecause,
      order: record.order?.snapshot ?? null,
      letGoAt: record.detachedAt,
      ending,
      superseded: record.superseded,
      version: record.version,
    }),
  );
};

const kept = async (dispatches: DispatchesInMemory): Promise<Dispatch> => {
  const record = await dispatches.repository.find(RUN);

  if (!record) {
    throw new Error('its record is gone');
  }

  return record;
};

oracleProperty({
  id: 'work-dispatch-stored',
  law: {
    statement:
      'The record of a run or a trial that is stored after everything that happens to it, and read back, holds all it was given and goes on by the same rules. It ends once and is let go of once. It is refused only before its run exists, and never enqueued once refused. What Spotlight is told of it is told once. A record from before there was some part means what it meant then, and one that no run can have is refused.',
    authority:
      "dispatch.aggregate.spec.ts: 'asks for its run to be enqueued once a task or chat orders it', 'leaves the enqueue of a trial to its requester', 'follows its task’s marks on a resume: it gains the tools they enable now and loses the others', 'records a tool its task’s marks enabled once, and never one its station config lists', 'says which memories it was briefed with once its run exists, and keeps no order after that', 'is refused only before its run exists, and never enqueued once refused', 'ends once, whether or not its enqueueing was marked first', 'hands the work over at its end only where its run hands over', 'keeps the end of a trial to itself', 'is superseded when its task let go of it and it then failed', 'is superseded the same when it failed before its task let go of it', 'is never superseded for a chat or a trial' and 'refuses stored state that breaks its rules'. station-config-parts.mapper.ts: 'one ordered before stations read memory files has none'. dispatch-stage.mapper.ts: 'was both refused and enqueued', 'was refused but keeps its order', 'was enqueued but keeps its order' and 'waits to be enqueued without an order'.",
    limits:
      'The real repository writes to and reads from a table in memory, which keeps json as text and gives each column its default; the database and its own checks are not here. One value for each part. A half ending or a half variant is refused by the database, not by this code. The order is any json here; work-orders-read-back reads what is in it.',
  },
  owns: [
    'src/contexts/work/infrastructure/persistence/drizzle/repositories/dispatch.repository.ts#DrizzleDispatchRepository.add',
    'src/contexts/work/infrastructure/persistence/drizzle/repositories/dispatch.repository.ts#DrizzleDispatchRepository.save',
    'src/contexts/work/infrastructure/persistence/drizzle/repositories/dispatch.repository.ts#DrizzleDispatchRepository.find',
    'src/contexts/work/infrastructure/persistence/drizzle/mappers/dispatch-stage.mapper.ts#dispatchStageOf',
    'src/contexts/work/infrastructure/persistence/drizzle/mappers/station-config-parts.mapper.ts#stationConfigPartsOf',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.rehydrate',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.withToolsOnMarks',
  ],
  histories: HISTORIES,
  label: ({ kind, parts, steps, older, damaged }) =>
    [
      `${kind} with ${parts.join(', ') || 'nothing more'}`,
      ...steps,
      ...(older ? [older] : []),
      ...(damaged ? [`its row is ${damaged}`] : []),
    ].join('; '),
  resolve: (history) => history,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const dispatches = new DispatchesInMemory();
    const cannot: number[] = [];

    await dispatches.repository.add(orderedAs(history));

    for (const [index, step] of history.steps.entries()) {
      const record = await kept(dispatches);

      try {
        await dispatches.repository.save(
          stepped(record, step, minute(index + 1)),
        );
      } catch (error) {
        if (!(error instanceof InvalidDispatchTransitionError)) {
          throw error;
        }
        cannot.push(index + 1);
      }
    }

    if (history.older) {
      dispatches.change(OLDER[history.older].change);
    }

    if (history.damaged) {
      dispatches.change(DAMAGED[history.damaged].change);
    }

    let record: unknown = REFUSED;

    try {
      record = shown(await kept(dispatches));
    } catch (error) {
      if (!(error instanceof InconsistentStateError)) {
        throw error;
      }
    }

    observe('record', record);
    observe(
      'tells',
      dispatches.events.map((event) =>
        event instanceof DispatchEnded
          ? `${event.kind} ${event.handsOver ? 'and hands over' : 'and keeps it'}`
          : event instanceof DispatchSuperseded
            ? `${event.kind} ${event.at.toISOString()}`
            : event.kind,
      ),
    );
    observe('cannot', cannot);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'record',
      'it holds what it was given and what happened',
      seen(observations, 'record'),
      expected.record,
    ) ??
    differs(
      'tells',
      'each is told once',
      seen(observations, 'tells'),
      expected.tells,
    ) ??
    differs(
      'cannot',
      'refused only before its run exists',
      seen(observations, 'cannot'),
      expected.cannot,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each is told once',
      history: { enumerated: 0 },
      corrupt: saying('tells', []),
    },
  ],
});
