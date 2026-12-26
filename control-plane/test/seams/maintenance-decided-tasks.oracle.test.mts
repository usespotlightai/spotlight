// Whose words on a task become corrections, and when they are sorted into patterns: once a person decided the task, and again for what comes later.
//
//   a member corrects the agent, then accepts the task        // → one correction, to be sorted
//   a member corrects it, and nobody decided the task yet     // → one correction, not sorted yet
//   it was sorted; a member corrects it once more             // → sorted again, in a new round
//   somebody outside the team says something                  // → no correction
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import type {
  PersonNote,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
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

const HAPPENINGS = [
  'a member writes a message',
  'a member answers the agent',
  'a member holds the task as wrong',
  'a member sends the task back',
  'somebody outside the team writes a message',
  'the world writes a message',
  'an agent writes a note',
  'a member accepts the task',
  'a member refuses a tool call of the agent',
  'a member renames the task',
  'Spotlight sorts its corrections',
] as const;

type Happening = (typeof HAPPENINGS)[number];

interface History {
  readonly happenings: readonly Happening[];
  // Whether the task is still there when Spotlight hears of it.
  readonly deleted: boolean;
}

const HISTORIES: readonly History[] = [
  ...sequences(HAPPENINGS, 4).map((happenings) => ({
    happenings,
    deleted: false,
  })),
  ...sequences(HAPPENINGS, 2).map((happenings) => ({
    happenings,
    deleted: true,
  })),
];

// ---- The model ----

interface Expected {
  // What was said, by its place on the task.
  readonly corrections: readonly string[];
  readonly sorting: 'not before it is decided' | 'to be sorted' | 'sorted';
  readonly round: number;
}

const CORRECTS: Readonly<Partial<Record<Happening, string>>> = {
  'a member writes a message': 'message',
  'a member answers the agent': 'message',
  'a member holds the task as wrong': 'held',
  'a member sends the task back': 'sent-back',
};

const expectedOf = ({ happenings, deleted }: History): Expected => {
  const corrections: string[] = [];
  let sorting: Expected['sorting'] = 'not before it is decided';
  let round = 0;
  const sortAgain = (): void => {
    if (sorting !== 'to be sorted') {
      sorting = 'to be sorted';
      round += 1;
    }
  };

  for (const [place, happening] of deleted ? [] : happenings.entries()) {
    const source = CORRECTS[happening];

    if (source !== undefined) {
      corrections.push(`${source} ${place}`);

      if (round > 0) {
        sortAgain();
      }
    }

    if (
      happening === 'a member accepts the task' ||
      happening === 'a member refuses a tool call of the agent'
    ) {
      sortAgain();
    }

    if (happening === 'Spotlight sorts its corrections' && round > 0) {
      sorting = 'sorted';
    }
  }

  return { corrections, sorting, round };
};

// ---- The driver ----

const NOW = Date.parse('2026-12-24T10:00:00.000Z');

const TASK = TaskId.of('task_1');

const TEAM = TeamId.of('team_1');

const LINE = LineId.of('line_1');

const ADA = UserId.of('user_ada');

const OUTSIDER = UserId.of('user_outside');

const ACTIONS: Readonly<Partial<Record<Happening, string>>> = {
  'a member holds the task as wrong': 'held-as-wrong',
  'a member sends the task back': 'sent-back',
  'a member accepts the task': 'accepted',
  'a member refuses a tool call of the agent': 'dismissed',
  'a member renames the task': 'renamed',
};

const KINDS: Readonly<Partial<Record<Happening, string>>> = {
  'a member writes a message': 'message',
  'a member answers the agent': 'answered',
  'somebody outside the team writes a message': 'message',
  'the world writes a message': 'message',
  'an agent writes a note': 'handed-over',
};

const walked = async ({ happenings, deleted }: History): Promise<Expected> => {
  const stored: Correction[] = [];
  let grouping: TaskGrouping | null = null;
  const noteAt = async (_task: TaskId, place: number): Promise<PersonNote> => ({
    position: place,
    voice:
      happenings[place] === 'the world writes a message' ? 'world' : 'person',
    author:
      happenings[place] === 'somebody outside the team writes a message'
        ? OUTSIDER
        : ADA,
    text: 'Use the shared date helper, not a new one',
    at: new Date(NOW + place * 60_000),
    movedTo: null,
  });
  const recording = new RecordCorrections(
    partial<WorkPort>({
      task: async (id) =>
        deleted
          ? null
          : {
              id,
              workspaceId: WorkspaceId.of('ws_1'),
              teamId: TEAM,
              lineId: LINE,
              title: 'Write the README',
              pullRequests: [],
            },
      message: noteAt,
      saidWith: noteAt,
      stopAnswered: async () => null,
      producingRuns: async () => [],
      agentRunBefore: async () => ({
        runId: RunId.of('run_1'),
        lineId: LINE,
        stationId: StationId.of('station_build'),
      }),
    }),
    partial<PeoplePort>({
      viewerOf: async (team, user) =>
        team === TEAM && user.equals(ADA) ? partial<TeamViewer>({}) : null,
    }),
    partial<LinesPort>({}),
    partial<CorrectionRepository>({
      withKey: async (_, key) =>
        stored.find((each) => each.key === key) ?? null,
      add: async (correction) => {
        stored.push(correction);
      },
      readCauseLater: async () => {},
    }),
    partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
    partial<TaskGroupingRepository>({
      ofTaskLocked: async () => grouping,
      add: async (added) => {
        grouping = added;
      },
      save: async (saved: TaskGrouping) => {
        grouping = saved;
      },
    }),
    { generate: () => `correction_${stored.length}` },
    { inTransaction: async <T,>(work: () => Promise<T>) => work() },
    partial<LoggerPort>({ info: () => {}, warn: () => {} }),
    { now: () => new Date(NOW), sleep: async () => {} },
    { mergedAt: async () => new Map() },
  );
  const sorted = (): void => {
    grouping = grouping?.pending ? grouping.grouped() : grouping;
  };

  for (const [place, happening] of happenings.entries()) {
    const action = ACTIONS[happening];
    const kind = KINDS[happening];

    if (action !== undefined) {
      await recording.actedOn({
        taskId: TASK,
        action,
        by: ADA,
        at: new Date(NOW + place * 60_000),
        notePosition: place,
      });
    } else if (kind === undefined) {
      sorted();
    } else {
      await recording.noted(TASK, place, kind);
    }
  }

  return outcomeOf(stored, grouping);
};

const outcomeOf = (
  stored: readonly Correction[],
  grouping: TaskGrouping | null,
): Expected => ({
  corrections: stored.map((each) => `${each.source} ${each.notePosition}`),
  sorting:
    grouping === null
      ? 'not before it is decided'
      : grouping.pending
        ? 'to be sorted'
        : 'sorted',
  round: grouping?.round ?? 0,
});

oracleProperty({
  id: 'maintenance-decided-tasks',
  law: {
    statement:
      'What a member of the team writes on a task, answers its agent, or says when they send it back or hold it as wrong is a correction. What an agent, the world, or somebody outside the team writes is none. The corrections of a task are sorted into patterns once a member accepts it or refuses a tool call of its agent, and in a new round each time it is decided again or another correction comes after they were sorted. As long as a round waits, nothing starts another one. On a task that is gone nothing is recorded or sorted.',
    authority:
      "maintenance-corrections.e2e-spec.ts: 'leaves out what a person outside the workspace said'; the code asks whether they belong to the team of the task. record-corrections.service.spec.ts: 'records a %s, so the classifier decides whether it corrects the agent (R8-7)' and 'leaves out a note of any other kind'. task-grouping.aggregate.spec.ts: 'is due as soon as the task is decided' and 'groups in a new round when the task is decided again'.",
    limits:
      'At most four happenings on one task, whose agent run is known. Who accepts the task or refuses the call is not looked at. That a refused call starts the sorting is how it works today, not a decision about the task: its run goes on. The run a send-back goes to is in record-corrections.service.spec.ts. A message that only asks to try again, and words that Spotlight hears of twice, are in the oracle maintenance-corrections-count.',
  },
  owns: [
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.noted',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.actedOn',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.decided',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.inside',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.fromNote',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#ACTED_AS',
    'src/contexts/maintenance/domain/aggregates/task-grouping.aggregate.ts#TaskGrouping.decided',
    'src/contexts/maintenance/domain/aggregates/task-grouping.aggregate.ts#TaskGrouping.decidedAgain',
  ],
  histories: HISTORIES,
  label: ({ happenings, deleted }) =>
    `${happenings.join('; ') || 'nothing happens'}${deleted ? '; the task is gone' : ''}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('task', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'task',
      'its corrections, and whether they are to be sorted',
      seen(observations, 'task'),
      expected,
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
      name: 'a correction nobody made',
      law: 'its corrections, and whether they are to be sorted',
      history: { enumerated: 0 },
      corrupt: saying('task', {
        corrections: ['message 0'],
        sorting: 'to be sorted',
        round: 1,
      }),
    },
  ],
});
