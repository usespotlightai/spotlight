// What is left of Maintenance after a task, a line, a team or a workspace is deleted: nothing about what is gone, and everything else.
//
//   a task is deleted     // → its corrections, digests and grouping go; a pattern keeps its corrections on other tasks
//   its line is deleted   // → the patterns, corrections and groupings of that line go too
//   its team is deleted   // → also what the team spent, its lessons and its refused repositories
//   a session of a deleted task had money put aside   // → the team’s month counts it at the estimate
import type {
  CorrectionsWithoutRunOf,
  CorrectionsWithoutRunPort,
} from '@maintenance/application/ports/corrections-without-run.port';
import { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ESTIMATED_SESSION_USD,
  GroupingSpend,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { RepositoryRefusals } from '@maintenance/domain/aggregates/repository-refusals.aggregate';
import type { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- Two workspaces, three teams, four lines and five tasks ----

const TASKS = {
  'task 1': { line: 'line 1', team: 'team 1', workspace: 'workspace 1' },
  'task 2': { line: 'line 1', team: 'team 1', workspace: 'workspace 1' },
  'task 3': { line: 'line 2', team: 'team 1', workspace: 'workspace 1' },
  'task 4': { line: 'line 3', team: 'team 2', workspace: 'workspace 1' },
  'task 5': { line: 'line 4', team: 'team 3', workspace: 'workspace 2' },
} as const;

type Task = keyof typeof TASKS;

const ALL_TASKS = [
  'task 1',
  'task 2',
  'task 3',
  'task 4',
  'task 5',
] as const satisfies readonly Task[];

const TEAMS = ['team 1', 'team 2', 'team 3'] as const;

const DELETED = [
  'task 1',
  'task 2',
  'task 3',
  'line 1',
  'line 2',
  'team 1',
  'team 2',
  'workspace 1',
] as const;

type Deleted = (typeof DELETED)[number];

interface History {
  readonly deleted: readonly Deleted[];
  // The task the pattern of line 1 is filed to, if any.
  readonly filedTo: 'task 1' | 'task 3' | null;
  // Whether each grouping has money put aside for its session.
  readonly reserved: boolean;
}

const HISTORIES: readonly History[] = sequences(DELETED, 3).flatMap((deleted) =>
  ([null, 'task 1', 'task 3'] as const).flatMap((filedTo) =>
    [false, true].map((reserved) => ({ deleted, filedTo, reserved })),
  ),
);

// ---- The model ----

interface Left {
  readonly corrections: readonly string[];
  readonly withoutRun: readonly string[];
  readonly groupings: readonly string[];
  readonly patterns: readonly string[];
  // The digests and the lessons only of lines that are still there: see the limits.
  readonly digests: readonly string[];
  readonly lessons: readonly string[];
  readonly refusals: readonly string[];
  readonly spends: readonly string[];
}

const placesOf = (task: Task): readonly string[] => [
  task,
  TASKS[task].line,
  TASKS[task].team,
  TASKS[task].workspace,
];

const workspaceOf = (team: string): string =>
  team === 'team 3' ? 'workspace 2' : 'workspace 1';

const expectedOf = ({ deleted, filedTo, reserved }: History): Left => {
  const gone = (places: readonly string[]): boolean =>
    deleted.some((each) => places.includes(each));
  const tasks = ALL_TASKS.filter((task) => !gone(placesOf(task)));
  const teams = TEAMS.filter((team) => !gone([team, workspaceOf(team)]));
  const lines = [
    { line: 'line 1', on: ['task 1', 'task 2'] },
    { line: 'line 2', on: ['task 3'] },
    { line: 'line 3', on: ['task 4'] },
    { line: 'line 4', on: ['task 5'] },
  ] as const;
  const patterns = lines.flatMap(({ line, on }) => {
    const left = on.filter((task) => tasks.includes(task));
    // The task it was filed to is gone, so no fix is on its way.
    const state =
      line !== 'line 1' || filedTo === null
        ? 'watching'
        : deleted.includes(filedTo)
          ? 'dismissed'
          : 'filed';

    return left.length > 0 ? [`${line} ${state}: ${left.join(', ')}`] : [];
  });

  return {
    corrections: tasks,
    withoutRun: tasks,
    groupings: tasks,
    digests: tasks,
    patterns,
    lessons: ALL_TASKS.filter((task) => !gone(placesOf(task).slice(1))),
    refusals: teams,
    spends: teams.map((team) => {
      const ofTeam = ALL_TASKS.filter((task) => TASKS[task].team === team);
      const settled = ofTeam.filter((task) => !tasks.includes(task)).length;

      return reserved
        ? `${team}: ${settled} at the estimate, ${ofTeam.length - settled} put aside`
        : `${team}: 0 at the estimate, 0 put aside`;
    }),
  };
};

// ---- The driver ----

const NOW = new Date('2026-12-16T10:00:00.000Z');

const idsOf = (task: Task) => ({
  taskId: TaskId.of(task),
  lineId: LineId.of(TASKS[task].line),
  teamId: TeamId.of(TASKS[task].team),
  workspaceId: WorkspaceId.of(TASKS[task].workspace),
});

type Kept = Partial<ReturnType<typeof idsOf>>;

// Rows as a repository keeps them, found by any of their places.
class Rows<T extends Kept> {
  constructor(public rows: readonly T[]) {}

  async ofTask(id: TaskId): Promise<T[]> {
    return this.rows.filter((each) => each.taskId?.equals(id));
  }

  async ofLine(id: LineId): Promise<T[]> {
    return this.rows.filter((each) => each.lineId?.equals(id));
  }

  async ofTeam(id: TeamId): Promise<T[]> {
    return this.rows.filter((each) => each.teamId?.equals(id));
  }

  async ofWorkspace(id: WorkspaceId): Promise<T[]> {
    return this.rows.filter((each) => each.workspaceId?.equals(id));
  }

  async remove(gone: T): Promise<void> {
    this.rows = this.rows.filter((each) => each !== gone);
  }
}

const memberOf = (task: Task) => ({
  correctionId: CorrectionId.of(`correction of ${task}`),
  taskId: TaskId.of(task),
  stationId: StationId.of('station_build'),
  at: NOW,
  by: 'person' as const,
  revert: false,
});

const patternOn = (task: Task): Pattern =>
  Pattern.ofCorrection({
    ...idsOf(task),
    id: PatternId.of(TASKS[task].line),
    key: 'missing-null-check',
    summary: 'Agents forget the null check on optional settings',
    type: 'codebase',
    member: memberOf(task),
    surfaces: true,
  });

const patternsOf = ({ filedTo }: History): readonly Pattern[] => {
  const first = patternOn('task 1').joined(memberOf('task 2'), true);

  return [
    filedTo === null
      ? first
      : first.filed({ kind: 'task', taskId: TaskId.of(filedTo) }, NOW),
    patternOn('task 3'),
    patternOn('task 4'),
    patternOn('task 5'),
  ];
};

const tasksOf = (rows: readonly Kept[]): readonly string[] =>
  rows.map((each) => each.taskId?.value ?? 'no task');

const leftOf = async (history: History): Promise<Left> => {
  const corrections = new Rows(
    ALL_TASKS.map((task) => partial<Correction>(idsOf(task))),
  );
  const withoutRun = new Rows(ALL_TASKS.map(idsOf));
  const digests = new Rows(
    ALL_TASKS.map((task) => partial<RunDigest>(idsOf(task))),
  );
  const lessons = new Rows(
    ALL_TASKS.map((task) => partial<Lesson & Kept>(idsOf(task))),
  );
  const refusals = new Rows(
    TEAMS.map((team) =>
      partial<RepositoryRefusals>({
        teamId: TeamId.of(team),
        workspaceId: WorkspaceId.of(workspaceOf(team)),
      }),
    ),
  );
  const groupings = new Rows(
    ALL_TASKS.map((task) => TaskGrouping.decided(idsOf(task))),
  );
  const spends = new Rows(
    refusals.rows.map((place) =>
      groupings.rows
        .filter((each) => history.reserved && each.teamId.equals(place.teamId))
        .reduce(
          (spend, each) => spend.reserve(each.session, 100),
          GroupingSpend.none({
            teamId: place.teamId,
            workspaceId: place.workspaceId,
            at: NOW,
          }),
        ),
    ),
  );
  let patterns = patternsOf(history);
  const patternsWhere = async (
    holds: (each: Pattern) => boolean | undefined,
  ): Promise<Pattern[]> => patterns.filter(holds);

  const erase = new EraseMaintenance(
    partial<CorrectionRepository>(corrections),
    partial<CorrectionsWithoutRunPort>({
      remove: async (of: CorrectionsWithoutRunOf) => {
        withoutRun.rows = withoutRun.rows.filter((each) =>
          'taskId' in of
            ? !each.taskId.equals(of.taskId)
            : 'lineId' in of
              ? !each.lineId.equals(of.lineId)
              : 'teamId' in of
                ? !each.teamId.equals(of.teamId)
                : !each.workspaceId.equals(of.workspaceId),
        );
      },
    }),
    partial<PatternRepository>({
      ofLineLocked: (id) => patternsWhere((each) => each.lineId.equals(id)),
      ofTeam: (id) => patternsWhere((each) => each.teamId.equals(id)),
      ofWorkspace: (id) => patternsWhere((each) => each.workspaceId.equals(id)),
      allFixedIn: (id) => patternsWhere((each) => each.fixedIn?.equals(id)),
      revertedIn: async () => [],
      cameBackAfter: (id) =>
        patternsWhere((each) => each.cameBackAfter?.equals(id)),
      allClosedIn: (id) => patternsWhere((each) => each.closedTask?.equals(id)),
      withTask: (id) =>
        patternsWhere(
          (each) =>
            each.evidence.source === 'corrections' &&
            each.evidence.members.some((member) => member.taskId.equals(id)),
        ),
      lock: async () => {},
      save: async (saved) => {
        patterns = patterns.flatMap((each) =>
          !each.id.equals(saved.id) ? [each] : saved.isWithdrawn ? [] : [saved],
        );
      },
    }),
    partial<TaskGroupingRepository>({
      ofTaskLocked: async (id) => (await groupings.ofTask(id))[0] ?? null,
      ofLine: (id) => groupings.ofLine(id),
      ofTeam: (id) => groupings.ofTeam(id),
      ofWorkspace: (id) => groupings.ofWorkspace(id),
      remove: (each) => groupings.remove(each),
    }),
    partial<GroupingSpendRepository>({
      holding: async (teamId, session) =>
        (await spends.ofTeam(teamId)).find((each) => each.holds(session)) ??
        null,
      save: async (saved) => {
        spends.rows = spends.rows.map((each) =>
          each.teamId.equals(saved.teamId) ? saved : each,
        );
      },
      ofTeam: (id) => spends.ofTeam(id),
      ofWorkspace: (id) => spends.ofWorkspace(id),
      remove: (each) => spends.remove(each),
    }),
    partial<RepositoryRefusalsRepository>(refusals),
    partial<RunDigestRepository>(digests),
    partial<LessonRepository>(lessons),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  for (const each of history.deleted) {
    if (each.startsWith('task')) {
      await erase.taskDeleted(TaskId.of(each));
    } else if (each.startsWith('line')) {
      await erase.lineDeleted(LineId.of(each));
    } else if (each.startsWith('team')) {
      await erase.teamDeleted(TeamId.of(each));
    } else {
      await erase.workspaceDeleted(WorkspaceId.of(each));
    }
  }

  const onLinesLeft = <T extends Kept>(rows: readonly T[]): readonly T[] =>
    rows.filter(
      (each) => !history.deleted.some((gone) => gone === each.lineId?.value),
    );

  return {
    corrections: tasksOf(corrections.rows),
    withoutRun: tasksOf(withoutRun.rows),
    groupings: tasksOf(groupings.rows),
    digests: tasksOf(onLinesLeft(digests.rows)),
    patterns: patterns.map((each) => {
      const tasks =
        each.evidence.source === 'corrections' ? each.evidence.members : [];

      return `${each.id.value} ${each.state}: ${tasksOf(tasks).join(', ')}`;
    }),
    lessons: tasksOf(onLinesLeft(lessons.rows)),
    refusals: refusals.rows.map((each) => each.teamId.value),
    spends: spends.rows.map(
      (each) =>
        `${each.teamId.value}: ${each.spentUsd / ESTIMATED_SESSION_USD} at the estimate, ${each.reserved.length} put aside`,
    ),
  };
};

oracleProperty({
  id: 'maintenance-erasure',
  law: {
    statement:
      'When a task, a line, a team or a workspace is deleted, Maintenance keeps none of its corrections, of those no run could take, of its groupings and of its patterns, and leaves those of every other place as they were. A pattern loses its corrections on a deleted task and goes with the last of them; one filed to that task is dismissed, as no fix is on its way. Digests go with their task, team or workspace, and lessons, refused repositories and spends with their team or workspace. Money put aside to group a task is counted at the estimate in the month of its team once the task or its line is deleted.',
    authority:
      "The service EraseMaintenance is what the events of a deleted task, line, team and workspace call, under the names 'maintenance.erase-…' in maintenance.subscribers.ts. erase-maintenance.service.spec.ts: 'withdraws its patterns as read under their lock, so a pattern saved meanwhile does not fail the erasure'.",
    limits:
      'The stores are in memory, so the queries of the repositories are not checked here. The lessons and the digests that a deleted line leaves are not judged: today they stay until the task, the team or the workspace goes, and whether they should is not decided. That a pattern dismissed because its task was closed can come back once that task is deleted (closedTaskLeft) is in the unit tests of the pattern. A transaction only passes through here, so nothing is said of a deletion that stops halfway. Patterns are of corrections; one of usage only forgets its example.',
  },
  owns: [
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#removedAll',
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#EraseMaintenance.lineDeleted',
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#EraseMaintenance.teamDeleted',
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#EraseMaintenance.workspaceDeleted',
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#EraseMaintenance.taskDeleted',
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#EraseMaintenance.withdrawn',
    'src/contexts/maintenance/application/services/erase-maintenance.service.ts#EraseMaintenance.ungrouped',
  ],
  histories: HISTORIES,
  label: ({ deleted, filedTo, reserved }) =>
    `the pattern of line 1 ${filedTo === null ? 'is watched' : `is filed to ${filedTo}`}, ${reserved ? 'money is put aside' : 'no money is put aside'}; deleted: ${deleted.join(', ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('left', await leftOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'left',
      'nothing of what is gone, and all of the rest',
      seen(observations, 'left'),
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
      name: 'everything is gone',
      law: 'nothing of what is gone, and all of the rest',
      history: { enumerated: 0 },
      corrupt: saying('left', null),
    },
  ],
});
