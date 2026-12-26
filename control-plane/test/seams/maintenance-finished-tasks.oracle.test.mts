// What Spotlight pays to sort the corrections of a task that its agent ends without a pull request: one session at most, and only once it ended.
//
//   a member corrects the agent; the agent ends the task          // → one paid session
//   the agent ends the task, and nobody corrected it              // → none
//   the end is heard twice, or the task ends a second time        // → still one
//   a member refuses a tool call, and the task goes on            // → none yet
//   it gets a pull request after all, which closes                // → sorted as any task that was decided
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
import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ESTIMATED_SESSION_USD,
  groupingCapOf,
  GroupingSpend,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import {
  TASK_FINISHED,
  type TaskFinishedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-finished.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What happens on a task ----

const HAPPENINGS = [
  'a member corrects the agent',
  'words from before the end are heard',
  'a member refuses a tool call',
  'the agent ends the task',
  'the agent ends the task, which is not heard yet',
  'the end is heard again',
  'the task is reopened',
  'the task gets a pull request',
  'the pull request closes',
  'Spotlight looks',
  'the session answers',
] as const;

// What can happen around the first correction of the task, and while Spotlight or an old server works.
const TWISTS = [
  'a member corrects the agent',
  'the first correction is retracted',
  'the retraction is undone',
  'an old server starts another round',
  'the agent ends the task',
  'the agent ends the task while Spotlight looks',
  'the task is reopened',
  'Spotlight looks',
  'the session answers',
] as const;

const DECISION = [
  'the task gets a pull request',
  'the pull request closes',
] as const;

type Happening = (typeof HAPPENINGS)[number] | (typeof TWISTS)[number];

const ENDS: ReadonlySet<Happening> = new Set([
  'the agent ends the task',
  'the agent ends the task, which is not heard yet',
  'the agent ends the task while Spotlight looks',
]);

// What the sessions say of the corrections they were asked about.
const ANSWERS = ['names each', 'names only the first', 'fails'] as const;

type Answer = (typeof ANSWERS)[number];

interface History {
  readonly happenings: readonly Happening[];
  readonly answer: Answer;
  // Whether the month's money is spent before anything happens.
  readonly capSpent: boolean;
}

const ENDED: readonly Happening[] = [
  'a member corrects the agent',
  'the agent ends the task',
];

// The answer that leaves something open is where a second session could start, so it gets the longest histories.
const mostHappenings = (answer: Answer): number =>
  answer === 'names only the first' ? 4 : 3;

const HISTORIES: readonly History[] = [
  ...ANSWERS.flatMap((answer) => [
    ...sequences(HAPPENINGS, mostHappenings(answer)).map((happenings) => ({
      happenings,
      answer,
      capSpent: false,
    })),
    ...[
      ...sequences(HAPPENINGS, 3),
      ...sequences(TWISTS, mostHappenings(answer)),
      ...sequences([...TWISTS, ...DECISION], 3),
    ].map((more) => ({
      happenings: [...ENDED, ...more],
      answer,
      capSpent: false,
    })),
    ...[
      ...sequences(HAPPENINGS, 3),
      ...sequences([...TWISTS, ...DECISION], 3),
    ].map((more) => ({
      happenings: [
        ...ENDED,
        'Spotlight looks' as const,
        'the session answers' as const,
        ...more,
      ],
      answer,
      capSpent: false,
    })),
  ]),
  ...sequences(HAPPENINGS, 3).map((more) => ({
    happenings: [...ENDED, ...more],
    answer: 'names each' as const,
    capSpent: true,
  })),
];

// ---- The model ----

interface Expected {
  // How many sessions were paid for.
  readonly paid: number;
  // How many of them have not answered yet, so that their money is put aside and not spent.
  readonly putAside: number;
  // The corrections that no session named, by their place on the task.
  readonly open: readonly number[];
  readonly sorting: 'not started' | 'to be sorted' | 'over';
}

// Who had the corrections sorted, and how far that is: with a session asked about some, once it was paid.
interface Sorting {
  readonly by: 'the end' | 'a decision';
  readonly at:
    | 'waits'
    | 'waits for next month'
    | 'another round of an old server'
    | 'over'
    | readonly number[];
}

interface State {
  readonly open: readonly number[];
  readonly paid: number;
  readonly sorting: Sorting | null;
  readonly finished: boolean;
  readonly retracted: boolean;
  readonly pullRequest: 'none' | 'open' | 'closed';
}

const endedByItself = ({ finished, pullRequest }: State): boolean =>
  finished && pullRequest === 'none';

const looked = (state: State, capSpent: boolean): State => {
  const { sorting, open, paid } = state;

  // What an old server started does not get a second session, and a session has nothing left to say once each correction it was asked about is retracted.
  if (
    sorting &&
    (sorting.at === 'another round of an old server' ||
      (typeof sorting.at === 'object' && open.length === 0))
  ) {
    return { ...state, sorting: { ...sorting, at: 'over' } };
  }

  if (sorting?.at !== 'waits') {
    return state;
  }

  const byTheEnd = sorting.by === 'the end';

  if (byTheEnd && (open.length === 0 || !endedByItself(state))) {
    return { ...state, sorting: null };
  }

  if (open.length === 0) {
    return { ...state, sorting: { ...sorting, at: 'over' } };
  }

  return capSpent
    ? { ...state, sorting: { ...sorting, at: 'waits for next month' } }
    : { ...state, paid: paid + 1, sorting: { ...sorting, at: open } };
};

const answered = (state: State, answer: Answer): State => {
  const { sorting } = state;

  if (!sorting || typeof sorting.at === 'string') {
    return state;
  }

  const said: readonly number[] = {
    'names each': sorting.at,
    'names only the first': sorting.at.slice(0, 1),
    fails: [],
  }[answer];
  const stillOpen = said.filter((each) => state.open.includes(each));
  // An answer about nothing that is still open closes all there is.
  const named =
    stillOpen.length > 0 || answer === 'fails' ? stillOpen : state.open;
  const open = state.open.filter((each) => !named.includes(each));
  const goesOn =
    sorting.by === 'a decision' && named.length > 0 && open.length > 0;

  // What a decided task still has open is looked at at once.
  return looked(
    {
      ...state,
      open,
      sorting: { by: sorting.by, at: goesOn ? 'waits' : 'over' },
    },
    false,
  );
};

const after = (
  state: State,
  place: number,
  { happenings, answer, capSpent }: History,
): State => {
  const { sorting } = state;
  const heardTheEnd = (next: State, started = sorting): State =>
    !started &&
    endedByItself(next) &&
    next.open.some((each) => madeBefore(happenings, each, place))
      ? { ...next, sorting: { by: 'the end', at: 'waits' } }
      : next;

  switch (happenings[place]) {
    case 'a member corrects the agent':
    case 'words from before the end are heard': {
      const next = { ...state, open: [...state.open, place] };

      return sorting?.by === 'a decision' && sorting.at === 'over'
        ? { ...next, sorting: { by: 'a decision', at: 'waits' } }
        : happenings[place] === 'words from before the end are heard'
          ? // The end was heard first, but it has them sorted too.
            heardTheEnd(next)
          : next;
    }
    case 'the agent ends the task':
      return heardTheEnd({ ...state, finished: true });
    case 'the agent ends the task, which is not heard yet':
      return { ...state, finished: true };
    case 'the agent ends the task while Spotlight looks': {
      const first = looked(state, capSpent);

      // Also when Spotlight forgot the sorting just now because the task went on: the end starts another.
      return heardTheEnd({ ...first, finished: true }, first.sorting);
    }
    case 'the first correction is retracted':
      return state.open.includes(0) || !state.retracted
        ? {
            ...state,
            retracted: true,
            open: state.open.filter((each) => each !== 0),
          }
        : state;
    case 'the retraction is undone': {
      if (!state.retracted) {
        return state;
      }

      const next = { ...state, retracted: false, open: [0, ...state.open] };

      if (sorting) {
        return sorting.by === 'a decision' && sorting.at === 'over'
          ? { ...next, sorting: { by: 'a decision', at: 'waits' } }
          : next;
      }

      return endedByItself(next) && madeBefore(happenings, 0, place)
        ? { ...next, sorting: { by: 'the end', at: 'waits' } }
        : next;
    }
    case 'an old server starts another round':
      return sorting?.by === 'the end' && sorting.at === 'over'
        ? {
            ...state,
            sorting: { by: 'the end', at: 'another round of an old server' },
          }
        : state;
    case 'the end is heard again':
      return heardTheEnd(state);
    case 'the task is reopened':
      return { ...state, finished: false };
    case 'the task gets a pull request':
      return state.pullRequest === 'none'
        ? { ...state, pullRequest: 'open' }
        : state;
    case 'the pull request closes':
      return state.pullRequest === 'open'
        ? {
            ...state,
            pullRequest: 'closed',
            sorting: {
              by: 'a decision',
              at:
                sorting &&
                sorting.at !== 'over' &&
                sorting.at !== 'another round of an old server'
                  ? sorting.at
                  : 'waits',
            },
          }
        : state;
    case 'Spotlight looks':
      return looked(state, capSpent);
    case 'the session answers':
      return answered(state, answer);
    // It decides nothing, since the task goes on.
    case 'a member refuses a tool call':
    default:
      return state;
  }
};

const expectedOf = (history: History): Expected => {
  const { paid, open, sorting } = history.happenings.reduce<State>(
    (state, _, place) => after(state, place, history),
    {
      open: [],
      paid: 0,
      sorting: null,
      finished: false,
      retracted: false,
      pullRequest: 'none',
    },
  );

  return {
    paid,
    putAside: typeof sorting?.at === 'object' ? 1 : 0,
    open,
    sorting:
      sorting === null
        ? 'not started'
        : sorting.at === 'over'
          ? 'over'
          : 'to be sorted',
  };
};

// Whether what was said at this place was said before the last end up to `now`.
const madeBefore = (
  happenings: readonly Happening[],
  place: number,
  now: number,
): boolean =>
  happenings[place] === 'words from before the end are heard' ||
  place < lastEndBefore(happenings, now);

// A task that is finished does not finish again before it is reopened.
const lastEndBefore = (
  happenings: readonly Happening[],
  now: number,
): number => {
  let last = -1;
  let finished = false;

  for (const [place, each] of happenings.slice(0, now + 1).entries()) {
    if (ENDS.has(each) && !finished) {
      last = place;
      finished = true;
    } else if (each === 'the task is reopened') {
      finished = false;
    }
  }

  return last;
};

// ---- The driver ----

const START = Date.parse('2026-12-04T10:00:00.000Z');
const HOUR_MS = 60 * 60_000;
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const LINE = LineId.of('line_1');
const TASK = TaskId.of('task_1');
const STATION = StationId.of('station_build');
const ADA = UserId.of('user_ada');
const PULL_REQUEST = 'https://github.com/acme/api/pull/7';
const CAP_USD = groupingCapOf(1);

interface Session {
  readonly asked: readonly string[];
  answered: boolean;
}

interface Observed extends Expected {
  readonly spentUsd: number;
}

const walked = async ({
  happenings,
  answer,
  capSpent,
}: History): Promise<Observed> => {
  const corrections = new Map<string, Correction>();
  const patterns = new Map<string, Pattern>();
  const sessions = new Map<string, Session>();
  let grouping: TaskGrouping | null = null;
  let finishedAt: Date | null = null;
  let pullRequest: { url: string; merged: boolean; closed: boolean } | null =
    null;
  let now = START;
  let ids = 0;
  const none = GroupingSpend.none({
    teamId: TEAM,
    workspaceId: WORKSPACE,
    at: new Date(START),
  });
  let spend = capSpent
    ? none
        .reserve('another task:1', CAP_USD)
        .settled(
          'another task:1',
          reported({ amount: CAP_USD, currency: 'USD' }),
        )
    : none;
  const before = spend.spentUsd;

  // Whoever wants the lock of the grouping while a transaction has it waits until that ends.
  let depth = 0;
  let isLocked = false;
  const waiting: (() => Promise<void>)[] = [];
  const transaction = {
    inTransaction: async <T,>(inside: () => Promise<T>): Promise<T> => {
      depth += 1;

      try {
        return await inside();
      } finally {
        depth -= 1;

        if (depth === 0) {
          isLocked = false;

          for (const next of waiting.splice(0)) {
            await next();
          }
        }
      }
    },
  };
  // Holds the task while its next reading is to see it end.
  const endsWhileRead = new Set<string>();
  const clock = { now: () => new Date(now), sleep: async () => {} };
  const logger = partial<LoggerPort>({ info: () => {}, warn: () => {} });
  const nextId = { generate: () => `id_${++ids}` };
  const store = async (each: Correction): Promise<void> => {
    corrections.set(each.id.value, each);
  };
  const keep = async (each: Pattern): Promise<void> => {
    patterns.set(each.id.value, each);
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
    causeKnown: async () => {},
    causeRead: async () => {},
    add: store,
    save: store,
  });
  const groupings = partial<TaskGroupingRepository>({
    ofTask: async () => grouping,
    ofTaskLocked: async () => {
      isLocked = depth > 0;

      return grouping;
    },
    nextDue: async (at) => (grouping?.isDue(at) ? grouping : null),
    add: async (each) => {
      if (grouping) {
        throw new Error('A task has one grouping.');
      }

      grouping = each;
    },
    save: async (each) => {
      grouping = each;
    },
    remove: async () => {
      grouping = null;
    },
  });
  const lines = partial<LinesPort>({
    line: async () =>
      partial<MaintainedLine>({
        id: LINE,
        enabled: true,
        repositories: ['acme/api'],
        stations: [],
      }),
    countOfTeam: async () => 1,
  });
  const noteAt = (position: number) => ({
    position,
    voice: 'person' as const,
    author: ADA,
    text: `Mistake ${position}: use the shared date helper`,
    at:
      happenings[position] === 'words from before the end are heard'
        ? new Date(START - HOUR_MS)
        : new Date(now),
    movedTo: null,
  });
  const work = partial<WorkPort>({
    task: async (id) => {
      const read = {
        id,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LINE,
        title: 'Answer the question',
        finishedAt,
        pullRequests: pullRequest ? [pullRequest] : [],
      };

      if (endsWhileRead.delete(id.value)) {
        finishedAt ??= new Date(now);

        if (isLocked) {
          waiting.push(hearsTheEnd);
        } else {
          await hearsTheEnd();
        }
      }

      return read;
    },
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
      const named =
        answer === 'names each' ? session.asked : session.asked.slice(0, 1);

      return answer === 'fails'
        ? { status: 'failed', reason: 'The session ended', charge }
        : {
            status: 'grouped',
            classifications: new Map(
              named.map((id) => [
                id,
                patternClassification({
                  key: `mistake-${corrections.get(id)?.notePosition ?? ''}`,
                  summary: 'The agent makes a mistake',
                  type: 'codebase',
                }),
              ]),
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
  const retractions = new CorrectionRetractions(
    kept,
    groupings,
    { dismissed: async () => false },
    { sendBackCauseChanged: async () => {} },
    { sidesChanged: async () => {} },
    work,
    transaction,
    clock,
    logger,
  );
  const first = (): Correction | undefined =>
    [...corrections.values()].find((each) => each.notePosition === 0);
  const looks = async (): Promise<void> => {
    await grouped.processDue();
    await grouped.idle();
  };
  const subscribers = maintenanceSubscribers(
    recording,
    grouped,
    partial({}),
    partial({}),
    partial({}),
    partial({}),
    partial({}),
    partial({}),
    partial({}),
    partial({}),
  );
  const hears = async (
    event: TaskFinishedIntegrationEvent | TaskActedOnIntegrationEvent,
  ): Promise<void> => {
    for (const each of subscribers) {
      if (each.kinds.includes(event.kind)) {
        await each.handle(event, anOutboxRecord());
      }
    }
  };
  const hearsTheEnd = async (): Promise<void> => {
    if (finishedAt) {
      await hears({
        kind: TASK_FINISHED,
        taskId: TASK.value,
        workspaceId: WORKSPACE.value,
        stationId: STATION.value,
        at: finishedAt.toISOString(),
      });
    }
  };
  const takes = async (place: number, happening: Happening): Promise<void> => {
    switch (happening) {
      case 'a member corrects the agent':
      case 'words from before the end are heard':
        await recording.noted(TASK, place, 'message');
        return;
      case 'a member refuses a tool call':
        await hears({
          kind: TASK_ACTED_ON,
          taskId: TASK.value,
          workspaceId: WORKSPACE.value,
          stationId: STATION.value,
          action: 'dismissed',
          by: ADA.value,
          afterRunId: 'run_1',
          tool: 'Bash',
          server: null,
          at: new Date(now).toISOString(),
          notePosition: null,
        });
        return;
      case 'the agent ends the task':
        finishedAt ??= new Date(now);
        await hearsTheEnd();
        return;
      case 'the agent ends the task, which is not heard yet':
        finishedAt ??= new Date(now);
        return;
      case 'the end is heard again':
        await hearsTheEnd();
        return;
      case 'the agent ends the task while Spotlight looks':
        endsWhileRead.add(TASK.value);
        await looks();

        // Spotlight had no reason to read the task.
        if (endsWhileRead.delete(TASK.value)) {
          finishedAt ??= new Date(now);
          await hearsTheEnd();
        }
        return;
      case 'the first correction is retracted': {
        const correction = first();

        if (correction) {
          await retractions.retract(correction, ADA);
        }
        return;
      }
      case 'the retraction is undone': {
        const correction = first();

        if (correction) {
          await retractions.restore(correction, ADA);
        }
        return;
      }
      case 'an old server starts another round':
        // It knows no grouping that is not decided, and leaves that column as it is.
        if (grouping && !grouping.isDecided && !grouping.pending) {
          grouping = TaskGrouping.rehydrate({
            taskId: TASK,
            workspaceId: WORKSPACE,
            teamId: TEAM,
            lineId: LINE,
            round: grouping.round + 1,
            decided: false,
            pending: true,
            job: PendingJob.fresh(),
            version: grouping.version,
          });
        }
        return;
      case 'the task is reopened':
        finishedAt = null;
        return;
      case 'the task gets a pull request':
        pullRequest ??= { url: PULL_REQUEST, merged: false, closed: false };
        return;
      case 'the pull request closes':
        if (pullRequest && !pullRequest.closed) {
          pullRequest = { ...pullRequest, merged: true, closed: true };
          await recording.decided(TASK);
        }
        return;
      case 'Spotlight looks':
        await looks();
        return;
      case 'the session answers':
        for (const [key, session] of sessions) {
          if (!session.answered) {
            session.answered = true;
            await grouped.settled({ purpose: 'grouping', key });
            await looks();
          }
        }
    }
  };

  for (const [place, happening] of happenings.entries()) {
    now += HOUR_MS;
    await takes(place, happening);
  }

  return {
    paid: sessions.size,
    putAside: spend.reserved.length,
    open: [...corrections.values()]
      .filter((each) => !each.classified)
      .map((each) => each.notePosition ?? -1),
    sorting: sortingOf(grouping),
    spentUsd: spend.spentUsd - before,
  };
};

const sortingOf = (grouping: TaskGrouping | null): Expected['sorting'] =>
  grouping === null
    ? 'not started'
    : grouping.pending
      ? 'to be sorted'
      : 'over';

// Whether a pull request of the task closed: only that decides it here.
const decidedIn = ({ happenings }: History): boolean =>
  happenings
    .slice(happenings.indexOf('the task gets a pull request'))
    .includes('the pull request closes') &&
  happenings.includes('the task gets a pull request');

oracleProperty({
  id: 'maintenance-finished-tasks',
  law: {
    statement:
      'When a task finishes without a pull request, what was corrected on it before that is sorted, in one paid session at most for the task: however often the end is heard, though the session fails or forgets some, and though the task is reopened, corrected and ended again. What was said before the end but is heard after it counts too; what is said after the end starts nothing. A task that nobody corrected costs nothing. A task that is reopened or gets a pull request before its session is paid for costs nothing yet, and nothing is lost when it ends again while Spotlight looks at it. A correction that was retracted when the task ended is sorted once that is undone, if nothing was paid for yet. A further round that an old server starts during a deploy ends without a session. Once a pull request of it closes, it is sorted like any task that was decided, with another session for what is left or comes later. Refusing a tool call starts nothing. No session starts while the money of the month is spent.',
    authority:
      'The owner decided on 2026-12-26 (point 15) that Spotlight also learns from corrections when an agent ends its task without a pull request, with at most one paid session for each such task, within the monthly cap. sorting-rounds.ts has the rule. task.aggregate.ts: finishHere records that a task finished, and not that a person accepted it.',
    limits:
      'One task with at most one pull request: up to four happenings where the session forgets some, and up to three where it names each or fails; or its end with a correction, with or without a session after it, and up to three more, or up to four of those around a retraction, an old server and an end that comes while Spotlight looks. An old server that asks its session itself is not looked at. Two servers that hear the end at once take turns on a lock, which is in maintenance-corrections.e2e-spec.ts. A person who moves the task to its last station decides it, which is in the oracle maintenance-decided-tasks. A month that ends is not looked at.',
  },
  owns: [
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.finished',
    'src/contexts/maintenance/application/services/sorting-at-task-end.ts#startedAtItsEnd',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.goesOnAfterTheEnd',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#beforeItsSession',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#finishedByItself',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#sortedAtItsEnd',
    'src/contexts/maintenance/domain/services/sorting-rounds.ts#afterOneMoreOpen',
    'src/contexts/maintenance/domain/aggregates/task-grouping.aggregate.ts#TaskGrouping.finished',
  ],
  histories: HISTORIES,
  label: ({ happenings, answer, capSpent }) =>
    `${happenings.join('; ') || 'nothing happens'}; a session ${answer}${capSpent ? '; the money of the month is spent' : ''}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const { spentUsd, putAside, paid, ...task } = await walked(history);

    observe('paid sessions', paid);
    observe('money', {
      spentSessions: Math.round(spentUsd / ESTIMATED_SESSION_USD),
      putAside,
    });
    observe('task', task);
  }),
  check: (history, observations, { paid, putAside, ...task }): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'more than one paid session',
      'one paid session at most until the task is decided',
      !decidedIn(history) && Number(seen(observations, 'paid sessions')) > 1,
      false,
    ) ??
    differs(
      'paid sessions',
      'a paid session only for an ended task with corrections from before its end',
      seen(observations, 'paid sessions'),
      paid,
    ) ??
    differs(
      'money',
      'each session is counted once in the money of the month, as put aside until it answers and as spent then',
      seen(observations, 'money'),
      { spentSessions: paid - putAside, putAside },
    ) ??
    differs(
      'task',
      'what is left open, and whether it is to be sorted',
      seen(observations, 'task'),
      task,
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
      name: 'a second session is paid for',
      law: 'one paid session at most until the task is decided',
      history: { enumerated: 0 },
      corrupt: saying('paid sessions', 2),
    },
    {
      name: 'a session about nothing is paid for',
      law: 'a paid session only for an ended task with corrections from before its end',
      history: { enumerated: 0 },
      corrupt: saying('paid sessions', 1),
    },
    {
      name: 'money is counted for no session',
      law: 'each session is counted once in the money of the month, as put aside until it answers and as spent then',
      history: { enumerated: 0 },
      corrupt: saying('money', { spentSessions: 1, putAside: 0 }),
    },
    {
      name: 'a correction nobody made is left open',
      law: 'what is left open, and whether it is to be sorted',
      history: { enumerated: 0 },
      corrupt: saying('task', { open: [0], sorting: 'not started' }),
    },
  ],
});
