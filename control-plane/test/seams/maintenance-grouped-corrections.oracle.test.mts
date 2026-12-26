// Which corrections of a task are sorted into patterns: every one, also one that comes while the others are being sorted.
//
//   A comes, the task is decided, the answer comes                // → A counts for its pattern
//   B comes after that                                            // → B is sorted by itself
//   B comes after Spotlight asked about A, before the answer      // → A counts by that answer, and B is sorted next
//   B comes while the answer about A is saved                     // → the same
//   the session about A fails                                     // → A stays open until something new happens on the task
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
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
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

// A session that never answers is given up after a day.
const ENDINGS = [...ANSWERS, 'never answers'] as const;

type Ending = (typeof ENDINGS)[number];

// When one more correction comes, seen from the first session.
const MOMENTS = [
  'while it runs',
  'while its answer is read',
  'while what it named is saved',
  'just before its round ends',
] as const;

type Moment = (typeof MOMENTS)[number];

// Whether the session comes to that moment: nothing is read or saved of an answer that is not there.
const comesTo = (moment: Moment, ending: Ending): boolean =>
  moment === 'while its answer is read'
    ? ending !== 'never answers'
    : moment === 'while what it named is saved'
      ? ending !== 'never answers' && ending !== 'fails'
      : true;

// What is left to do is done at the end: the task is decided, and Spotlight looks until every answer came.
type History =
  | { readonly steps: readonly Step[] }
  // So many corrections, all there when the task is decided, and what each session in turn says; one after those names each.
  | { readonly corrections: number; readonly answers: readonly Answer[] }
  // The same, and one more that comes late, and a task that is decided again so often once Spotlight stopped sorting.
  | {
      readonly corrections: number;
      readonly late: Moment | null;
      readonly endings: readonly Ending[];
      readonly decidedAgain: number;
    };

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 5).map((steps) => ({ steps })),
  ...[1, 2, 3, 4].flatMap((corrections) =>
    sequences(ANSWERS, 4).map((answers) => ({ corrections, answers })),
  ),
  ...[1, 2].flatMap((corrections) =>
    [null, ...MOMENTS].flatMap((late) =>
      sequences(ENDINGS, 3)
        .filter(
          ([first = 'names each']) => late === null || comesTo(late, first),
        )
        .flatMap((endings) =>
          [0, 1, 2].map((decidedAgain) => ({
            corrections,
            late,
            endings,
            decidedAgain,
          })),
        ),
    ),
  ),
];

// ---- The model ----

interface Expected {
  // Each correction with how often it counts for the pattern of its mistake.
  readonly counted: Readonly<Record<string, number>>;
  readonly leftToSort: boolean;
  readonly putAside: number;
}

interface Model extends Expected {
  // Those no session has judged.
  readonly open: readonly string[];
  // How many sessions there are, where the model tells it.
  readonly sessions: number | null;
}

interface Observed extends Expected {
  readonly open: readonly string[];
  readonly sessions: number;
  // Those that failed, or were given up.
  readonly unanswered: number;
}

const WORDS = ['A', 'B', 'C', 'D'] as const;

const cameIn = (history: History): readonly string[] =>
  'steps' in history
    ? WORDS.filter((each) =>
        history.steps.some((step) => step === `${each} comes`),
      )
    : WORDS.slice(
        0,
        history.corrections + ('late' in history && history.late ? 1 : 0),
      );

// How many of the corrections count: the sessions name them one after the other, until one names them all, or gives up on the rest.
const countingIn = (
  history: Exclude<History, { readonly endings: unknown }>,
): number => {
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

// A session about all that is open: one that names some closes those, and one that names none closes all it could be asked about, both to be followed by another for what is left. One without an answer closes nothing, and none follows it until the task is decided again.
const endingOf = (
  history: Extract<History, { readonly endings: unknown }>,
): Model => {
  const [late = null] = history.late ? [WORDS[history.corrections]] : [];
  const counted: string[] = [];
  let open: readonly string[] = WORDS.slice(0, history.corrections);
  let sessions = 0;

  for (let decided = 0; decided <= history.decidedAgain; decided += 1) {
    let goesOn = open.length > 0;

    while (goesOn) {
      const ending = history.endings[sessions] ?? 'names each';
      const asked = open;
      const named =
        ending === 'names each'
          ? asked
          : ending === 'names only the first'
            ? asked.slice(0, 1)
            : [];

      sessions += 1;

      if (sessions === 1 && late) {
        open = [...open, late];
      }

      // One that came while the session ran is there when its answer is read, and closed with the others by one that names none.
      const closed =
        ending !== 'names none'
          ? named
          : sessions === 1 && history.late === 'while it runs'
            ? open
            : asked;

      counted.push(...named);
      open = open.filter((each) => !closed.includes(each));
      goesOn = closed.length > 0 && open.length > 0;
    }
  }

  return {
    counted: Object.fromEntries(
      cameIn(history).map((each) => [each, counted.includes(each) ? 1 : 0]),
    ),
    leftToSort: false,
    putAside: 0,
    open,
    sessions,
  };
};

const expectedOf = (history: History): Model => {
  if ('endings' in history) {
    return endingOf(history);
  }

  const played =
    'answers' in history
      ? endingOf({
          corrections: history.corrections,
          late: null,
          endings: history.answers,
          decidedAgain: 0,
        })
      : { open: [], sessions: null };

  return {
    counted: Object.fromEntries(
      cameIn(history).map((each, at) => [
        each,
        at < countingIn(history) ? 1 : 0,
      ]),
    ),
    leftToSort: false,
    putAside: 0,
    open: played.open,
    sessions: played.sessions,
  };
};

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
  readonly answer: Ending;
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
  const endings: readonly Ending[] =
    'steps' in history
      ? []
      : 'endings' in history
        ? history.endings
        : history.answers;
  let late = 'late' in history ? history.late : null;
  // The rest of what one step does is done as if at once, so what comes late comes between two of them.
  const comes = async (moment: Moment): Promise<void> => {
    if (late === moment && 'corrections' in history) {
      late = null;
      await recording.noted(TASK, history.corrections, 'message');
    }
  };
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
  const sorted = async (each: Correction): Promise<void> => {
    await store(each);
    await comes('while what it named is saved');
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
    save: sorted,
  });
  const groupings = partial<TaskGroupingRepository>({
    ofTask: async () => grouping,
    // Whoever records a correction first has the lock first.
    ofTaskLocked: async () => {
      if (sessions.size > 0) {
        await comes('just before its round ends');
      }

      return grouping;
    },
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
      finishedAt: null,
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
    partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
  );
  const grouper: CorrectionGrouperPort = {
    group: async ({ taskId, round, corrections: open }) => {
      const key = `${taskId.value}:${round}`;
      const session = sessions.get(key) ?? {
        asked: open.map((each) => each.id),
        answer:
          'steps' in history
            ? 'names each'
            : (endings[sessions.size] ?? 'names each'),
        answered: false,
      };

      sessions.set(key, session);

      if (!session.answered) {
        return { status: 'waiting' };
      }

      await comes('while its answer is read');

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
      lockLines: async () => {},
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
    await comes('while it runs');

    for (const [key, session] of sessions) {
      if (!session.answered && session.answer !== 'never answers') {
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

  // A session that never answers is looked at each hour of a day.
  const mostLooks = 'endings' in history ? 100 : 8;
  const sortsAll = async (): Promise<void> => {
    for (let more = 0; isPending() && more < mostLooks; more += 1) {
      await looks();
      await answers();
    }
  };

  await sortsAll();

  if ('endings' in history) {
    for (let again = 0; again < history.decidedAgain; again += 1) {
      await recording.decided(TASK);
      await sortsAll();
    }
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
    open: [...corrections.values()]
      .filter((each) => !each.classified)
      .map((each) => each.text?.slice('Mistake '.length, 9) ?? ''),
    sessions: sessions.size,
    unanswered: [...sessions.values()].filter(
      ({ answer }) => answer === 'fails' || answer === 'never answers',
    ).length,
  };
};

oracleProperty({
  id: 'maintenance-grouped-corrections',
  law: {
    statement:
      'Once a task is decided, each correction of it is sorted, and counts once for the pattern of its mistake, whenever it comes: before the task is decided, while Spotlight waits for the answer about the others, while that answer is read and saved, or after it. Each session that names something closes at least one correction, and leaves those it forgot to a next one. One that names none closes all that were open when its answer was read, and only one that came after that is sorted next. One that fails, or does not answer for a day, closes nothing: the corrections stay open, and only something new on the task starts another session for them: another correction, a decision, a restored correction, an outside cause found later or a review put in its own words. So there are never more sessions than corrections and sessions without an answer together. In the end no round is under way, and no money is put aside.',
    authority:
      "The class comment of the grouping loop: a task is sorted again when a correction comes after it was sorted. record-corrections.service.spec.ts and maintenance-corrections.e2e-spec.ts: 'surfaces a repeated correction, files it as a task and follows it through'.",
    limits:
      'One task. Either two corrections that come at any moment, with answers that name each correction they were asked about; or one to four that are all there when the task is decided, with answers that forget some, name none or fail; or one or two with one more that comes at a moment of the first session, and a task that is decided up to two times again. A correction that comes while a session runs that then names none is closed unread with the others, also when that session names only one that was retracted meanwhile, and one that comes while a session runs that then fails waits with them for something new on the task. That a round does not end while a correction is being recorded is a lock, which is in maintenance-corrections.e2e-spec.ts: here one of the two is always done first. A correction whose words change, or that is restored, is open again and can cause one more session. A month whose money is spent is in the e2e tests.',
  },
  owns: [
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.grouped',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.joined',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.saved',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.refusing',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.settled',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#sortedByAnswer',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#afterSorting',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#afterNothingToSort',
  ],
  histories: HISTORIES,
  label: (history) =>
    'steps' in history
      ? history.steps.join('; ')
      : 'answers' in history
        ? `${history.corrections} corrections; the sessions: ${history.answers.join('; ')}`
        : `${history.corrections} corrections, ${history.late ? `one more ${history.late}` : 'none late'}, decided ${history.decidedAgain} times again; the sessions: ${history.endings.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const { sessions, unanswered, open, ...end } = await walked(history);

    observe('in the end', end);
    observe('open', open);
    observe('sessions', sessions);
    observe('unanswered', unanswered);
  }),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'in the end',
      'each correction counts once for its pattern',
      seen(observations, 'in the end'),
      {
        counted: expected.counted,
        leftToSort: expected.leftToSort,
        putAside: expected.putAside,
      },
    ) ??
    differs(
      'open',
      'only what no session answered about stays open',
      seen(observations, 'open'),
      expected.open,
    ) ??
    differs(
      'sessions beyond one for each correction and each without an answer',
      'each session closes a correction, or ends without an answer',
      Math.max(
        0,
        Number(seen(observations, 'sessions')) -
          cameIn(history).length -
          Number(seen(observations, 'unanswered')),
      ),
      0,
    ) ??
    differs(
      'sessions',
      'another session only for what is left, or once something new happens',
      expected.sessions === null ? null : seen(observations, 'sessions'),
      expected.sessions,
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
      law: 'each session closes a correction, or ends without an answer',
      history: { enumerated: 0 },
      corrupt: saying('sessions', 5),
    },
    {
      name: 'a correction is left open',
      law: 'only what no session answered about stays open',
      history: { enumerated: 0 },
      corrupt: saying('open', ['A']),
    },
    {
      name: 'one session more than needed',
      law: 'another session only for what is left, or once something new happens',
      history: { enumerated: HISTORIES.length - 1 },
      corrupt: saying('sessions', 1),
    },
  ],
});
