// Which corrections of a task are sorted into patterns: every one, also one that comes while the others are being sorted.
//
//   A comes, the task is decided, the answer comes                // → A counts for its pattern
//   B comes after that                                            // → B is sorted by itself
//   B comes after Spotlight asked about A, before the answer      // → A counts by that answer, and B is sorted next
import type { CorrectionGrouperPort } from '@maintenance/application/ports/correction-grouper.port';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type { GroupingNoticesPort } from '@maintenance/application/ports/grouping-notices.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ESTIMATED_SESSION_USD,
  GroupingSpend,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What happens on a task ----

const STEPS = [
  'A comes',
  'B comes',
  'the task is decided',
  'Spotlight looks',
  'the answer comes',
] as const;

type Step = (typeof STEPS)[number];

// What one session says of the corrections it was asked about.
const ANSWERS = [
  'names each',
  'names only the first',
  'names none',
  'fails',
] as const;

type Answer = (typeof ANSWERS)[number];

// What is left to do is done at the end: the task is decided, and Spotlight looks until every answer came.
type History =
  | { readonly steps: readonly Step[] }
  // So many corrections, all there when the task is decided, and what each session in turn says; one after those names each.
  | { readonly corrections: number; readonly answers: readonly Answer[] };

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 5).map((steps) => ({ steps })),
  ...[1, 2, 3, 4].flatMap((corrections) =>
    sequences(ANSWERS, 4).map((answers) => ({ corrections, answers })),
  ),
];

// ---- The model ----

interface Expected {
  // Each correction with how often it counts for the pattern of its mistake.
  readonly counted: Readonly<Record<string, number>>;
  readonly leftToSort: boolean;
  readonly putAside: number;
}

interface Observed extends Expected {
  readonly sessions: number;
}

const WORDS = ['A', 'B', 'C', 'D'] as const;

const cameIn = (history: History): readonly string[] =>
  'steps' in history
    ? WORDS.filter((each) =>
        history.steps.some((step) => step === `${each} comes`),
      )
    : WORDS.slice(0, history.corrections);

// How many of the corrections count: the sessions name them one after the other, until one names them all, or gives up on the rest.
const countingIn = (history: History): number => {
  const all = cameIn(history).length;

  if ('steps' in history) {
    return all;
  }

  const last = history.answers.findIndex(
    (each) => each !== 'names only the first',
  );
  const before = last === -1 ? history.answers.length : last;

  return last === -1 || history.answers[last] === 'names each'
    ? all
    : Math.min(before, all);
};

const expectedOf = (history: History): Expected => ({
  counted: Object.fromEntries(
    cameIn(history).map((each, at) => [each, at < countingIn(history) ? 1 : 0]),
  ),
  leftToSort: false,
  putAside: 0,
});

// ---- The driver ----

const START = Date.parse('2026-12-24T10:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const LINE = LineId.of('line_1');
const TASK = TaskId.of('task_1');
const STATION = StationId.of('station_build');
const ADA = UserId.of('user_ada');

interface Session {
  readonly asked: readonly string[];
  readonly answer: Answer;
  answered: boolean;
}

const namedBy = ({ asked, answer }: Session): readonly string[] =>
  answer === 'names each'
    ? asked
    : answer === 'names only the first'
      ? asked.slice(0, 1)
      : [];

const walked = async (history: History): Promise<Observed> => {
  const steps: readonly Step[] = 'steps' in history ? history.steps : [];
  const corrections = new Map<string, Correction>();
  const patterns = new Map<string, Pattern>();
  // One session for each key, about what was open when it was ordered, as Assist keeps them.
  const sessions = new Map<string, Session>();
  let grouping: TaskGrouping | null = null;
  let now = START;
  let ids = 0;
  let spend = GroupingSpend.none({
    teamId: TEAM,
    workspaceId: WORKSPACE,
    at: new Date(START),
  });

  const transaction = {
    inTransaction: async <T,>(work: () => Promise<T>) => work(),
  };
  const clock = { now: () => new Date(now), sleep: async () => {} };
  const logger = partial<LoggerPort>({ info: () => {}, warn: () => {} });
  const nextId = { generate: () => `id_${++ids}` };
  const store = async (each: Correction): Promise<void> => {
    corrections.set(each.id.value, each);
  };
  const keep = async (each: Pattern): Promise<void> => {
    if (each.isWithdrawn) {
      patterns.delete(each.id.value);
    } else {
      patterns.set(each.id.value, each);
    }
  };
  const kept = partial<CorrectionRepository>({
    withKey: async (_, key) =>
      [...corrections.values()].find((each) => each.key === key) ?? null,
    ofTask: async () => [...corrections.values()],
    find: async (wanted) =>
      [...corrections.values()].filter((each) =>
        wanted.some((id) => id.equals(each.id)),
      ),
    causeBeingRead: async () => new Set<string>(),
    readCauseLater: async () => {},
    add: store,
    save: store,
  });
  const groupings = partial<TaskGroupingRepository>({
    ofTask: async () => grouping,
    nextDue: async (at) => (grouping?.isDue(at) ? grouping : null),
    add: async (each) => {
      grouping = each;
    },
    save: async (each) => {
      grouping = each;
    },
  });
  const line = partial<MaintainedLine>({
    id: LINE,
    enabled: true,
    repositories: ['acme/api'],
    stations: [],
  });
  const lines = partial<LinesPort>({
    line: async () => line,
    countOfTeam: async () => 1,
  });
  const noteAt = (position: number) => ({
    position,
    voice: 'person' as const,
    author: ADA,
    text: `Mistake ${WORDS[position]}: use the shared date helper`,
    at: new Date(START),
    movedTo: null,
  });
  const work = partial<WorkPort>({
    task: async (id) => ({
      id,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
      title: 'Write the README',
      pullRequests: [],
    }),
    message: async (_, position) => noteAt(position),
    saidWith: async (_, position) => noteAt(position),
    stopAnswered: async () => null,
    producingRuns: async () => [],
    agentRunBefore: async () => ({
      runId: RunId.of('run_1'),
      lineId: LINE,
      stationId: STATION,
    }),
  });
  const recording = new RecordCorrections(
    work,
    partial<PeoplePort>({ viewerOf: async () => partial<TeamViewer>({}) }),
    lines,
    kept,
    partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
    groupings,
    nextId,
    transaction,
    logger,
    clock,
  );
  const grouper: CorrectionGrouperPort = {
    group: async ({ taskId, round, corrections: open }) => {
      const key = `${taskId.value}:${round}`;
      const session = sessions.get(key) ?? {
        asked: open.map((each) => each.id),
        answer:
          'steps' in history
            ? 'names each'
            : (history.answers[sessions.size] ?? 'names each'),
        answered: false,
      };

      sessions.set(key, session);

      if (!session.answered) {
        return { status: 'waiting' };
      }

      const charge = reported({
        amount: ESTIMATED_SESSION_USD,
        currency: 'USD',
      });

      return session.answer === 'fails'
        ? { status: 'failed', reason: 'The session ended', charge }
        : {
            status: 'grouped',
            classifications: new Map(
              namedBy(session).map((id) => {
                const word =
                  corrections.get(id)?.text?.slice('Mistake '.length, 9) ?? '';

                return [
                  id,
                  patternClassification({
                    key: `mistake-${word.toLowerCase()}`,
                    summary: `The agent makes mistake ${word}`,
                    type: 'codebase',
                  }),
                ];
              }),
            ),
            sameMistakes: [],
            charge,
          };
    },
    roundOf: ({ key }) => ({
      taskId: TASK,
      round: Number(key.split(':')[1]),
    }),
  };
  const grouped = new GroupCorrections(
    groupings,
    kept,
    partial<PatternRepository>({
      ofLine: async () => [...patterns.values()],
      ofLineLocked: async () => [...patterns.values()],
      withKey: async (_line, _source, key) =>
        [...patterns.values()].find((each) => each.key === key) ?? null,
      add: keep,
      save: keep,
    }),
    partial<GroupingSpendRepository>({
      holding: async (_, session) => (spend.holds(session) ? spend : null),
      month: async () => spend,
      save: async (each) => {
        spend = each;
      },
    }),
    grouper,
    lines,
    work,
    partial<GroupingNoticesPort>({ held: async () => {} }),
    nextId,
    clock,
    logger,
    transaction,
    partial<ErrorReportsPort>({
      report: (error) => {
        throw error;
      },
    }),
    partial<TelemetryPort>({
      inSpan: async (_name, _ids, run) => run(),
      count: () => {},
    }),
  );
  const looks = async (): Promise<void> => {
    now += 60 * 60_000;
    await grouped.processDue();
    await grouped.idle();
  };
  const answers = async (): Promise<void> => {
    for (const [key, session] of sessions) {
      if (!session.answered) {
        session.answered = true;
        await grouped.settled({ purpose: 'grouping', key });
      }
    }
  };
  const takes = (step: Step): Promise<void> => {
    switch (step) {
      case 'A comes':
      case 'B comes':
        return recording.noted(TASK, step === 'A comes' ? 0 : 1, 'message');
      case 'the task is decided':
        return recording.decided(TASK);
      case 'Spotlight looks':
        return looks();
      case 'the answer comes':
        return answers();
    }
  };
  const isPending = (): boolean => grouping?.pending ?? false;

  if ('steps' in history) {
    for (const step of history.steps) {
      await takes(step);
    }
  } else {
    for (let each = 0; each < history.corrections; each += 1) {
      await recording.noted(TASK, each, 'message');
    }
  }

  // Deciding it again changes nothing while it is still being sorted.
  if (!steps.includes('the task is decided')) {
    await recording.decided(TASK);
  }

  for (let more = 0; isPending() && more < 8; more += 1) {
    await looks();
    await answers();
  }

  return {
    counted: Object.fromEntries(
      [...corrections.values()].map((each) => [
        each.text?.slice('Mistake '.length, 9) ?? '',
        [...patterns.values()].flatMap((pattern) =>
          pattern.members.filter((member) =>
            member.correctionId.equals(each.id),
          ),
        ).length,
      ]),
    ),
    leftToSort: isPending(),
    putAside: spend.reserved.length,
    sessions: sessions.size,
  };
};

oracleProperty({
  id: 'maintenance-grouped-corrections',
  law: {
    statement:
      'Once a task is decided, each correction of it is sorted, and counts once for the pattern of its mistake, whenever it comes: before the task is decided, while Spotlight waits for the answer about the others, or after it. A session that forgets some of them leaves those to a next one, but one that names none, or fails, is the last. So a task causes at most as many sessions as it has corrections. In the end no correction is left to sort, and no money is put aside.',
    authority:
      "The class comment of the grouping loop: a task is sorted again when a correction comes after it was sorted. record-corrections.service.spec.ts and maintenance-corrections.e2e-spec.ts: 'surfaces a repeated correction, files it as a task and follows it through'.",
    limits:
      'One task. Either two corrections that come at any moment, with answers that name each correction they were asked about; or one to four that are all there when the task is decided, with answers that forget some, name none or fail. A correction whose words change, or that is restored, is open again and can cause one more session. A month whose money is spent is in the e2e tests.',
  },
  owns: [
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.grouped',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.joined',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.saved',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.refusing',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.settled',
  ],
  histories: HISTORIES,
  label: (history) =>
    'steps' in history
      ? history.steps.join('; ')
      : `${history.corrections} corrections; the sessions: ${history.answers.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const { sessions, ...end } = await walked(history);

    observe('in the end', end);
    observe('sessions', sessions);
  }),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'in the end',
      'each correction counts once for its pattern',
      seen(observations, 'in the end'),
      expected,
    ) ??
    differs(
      'sessions beyond one for each correction',
      'at most one session for each correction',
      Math.max(
        0,
        Number(seen(observations, 'sessions')) - cameIn(history).length,
      ),
      0,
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
      name: 'a correction is lost',
      law: 'each correction counts once for its pattern',
      history: { enumerated: 0 },
      corrupt: saying('in the end', {
        counted: { A: 0 },
        leftToSort: false,
        putAside: 0,
      }),
    },
    {
      name: 'a task never stops asking',
      law: 'at most one session for each correction',
      history: { enumerated: 0 },
      corrupt: saying('sessions', 5),
    },
  ],
});
