import type {
  RunTurnsPort,
  TurnFacts,
} from '@runs/application/ports/run-turns.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LifecycleHooksPort } from '@work/application/ports/lifecycle-hooks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { pullRequestChecks } from '@work/application/ports/pull-request-checks.fake-spec';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
// The turn of a run ends: Spotlight moves the task on, puts it to a person, or lets the run go on. Word of the end can come twice, and Spotlight can fail halfway.
//
//   the run passes the task on, and word of it comes twice                 // → the task moves on once
//   the run asks a person, and Spotlight fails before the run is kept      // → the person is asked once, and the run is kept
//   a person moves the task while the turn is taken                        // → it stays where the person put it, and the run ends
//   a person stops the run while the hooks look at where the task goes     // → the task stays, and waits for a person
import {
  cannedJournalReadings,
  turnFacts,
} from '@work/application/ports/runs.fake-spec';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { LineResuming } from '@work/application/services/line-resuming.service';
import { resumingWith } from '@work/application/services/resume-task-run.fake-spec';
import { RunRouting } from '@work/application/services/run-routing.service';
import { TakeTurn } from '@work/application/services/take-turn.service';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

// Who started the run, and what the task went through while it worked.
const TASKS = [
  'its line started it',
  'its line started it, and a person answered it meanwhile',
  'a person started it, with the line on hold',
] as const;

const TURNS = [
  'passes the task on',
  'says that the task is done',
  'asks a person',
  'says nothing',
  'fails',
  'was stopped',
  'passes the task on, though asked to stop',
  'says that the task is done, though asked to stop',
  'asks a person, though asked to stop',
  'passes the task on, though it failed',
] as const;

const BEFORE = [
  'nothing',
  'a person moved the task',
  'the task was deleted',
] as const;

const AMID = [
  'nothing',
  'word of the same turn comes again',
  'a person moves the task',
  'a person stops the run while the hooks are asked',
] as const;

const TROUBLES = [
  'none',
  'the task is not saved',
  'the run is not told',
  'the run is told, but Spotlight does not hear so',
] as const;

interface History {
  readonly task: (typeof TASKS)[number];
  readonly turn: (typeof TURNS)[number];
  readonly before: (typeof BEFORE)[number];
  // Between the reading of the task and the first write. No hook is asked for a run that hands nothing over, or that a person drives.
  readonly amid: (typeof AMID)[number];
  // It happens once.
  readonly trouble: (typeof TROUBLES)[number];
}

const histories = TASKS.flatMap((task) =>
  TURNS.flatMap((turn) =>
    BEFORE.flatMap((before) =>
      (before === 'nothing' ? AMID : (['nothing'] as const)).flatMap((amid) =>
        TROUBLES.map((trouble): History => ({
          task,
          turn,
          before,
          amid,
          trouble,
        })),
      ),
    ),
  ),
);

const NOW = new Date('2026-12-01T09:00:00.000Z');
const RUN = RunId.of('run_1');
const BUILD = StationId.of('station_build');
const DEPLOY = StationId.of('station_deploy');
const TRIAGE = StationId.of('station_triage');
const ANN = UserId.of('user_ann');

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: TRIAGE,
      key: StationKey.of('triage'),
      name: StationName.of('Triage'),
      position: 0,
      kind: 'backlog',
    }),
    stationOf({
      id: BUILD,
      key: StationKey.of('build'),
      name: StationName.of('Build'),
      position: 1,
      harness: HarnessId.of('dev'),
      routes: routesOf({ stations: [DEPLOY], ends: true }),
    }),
    stationOf({
      id: DEPLOY,
      key: StationKey.of('deploy'),
      name: StationName.of('Deploy'),
      position: 2,
      harness: HarnessId.of('dev'),
    }),
    stationOf({
      id: StationId.of('station_completed'),
      key: StationKey.of('completed'),
      name: StationName.of('Done'),
      position: 3,
      kind: 'completed',
    }),
  ],
});

const ANNS_VIEW = {
  person: ANN,
  team: TeamStanding.of({
    seesTeam: true,
    actsOnTeam: true,
    memberOfTeam: true,
  }),
  actors: everybodyActs,
};

const notedBy = (voice: Voice, body: string) => ({
  line: LINE,
  body: TaskNoteBody.of(body),
  at: NOW,
  voice,
});

const taskOf = (how: History['task']): Task => {
  const task = Task.add({
    line: LINE,
    at: BUILD,
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: ANN,
    now: NOW,
    newId: () => 'task_1',
  });

  switch (how) {
    case 'its line started it':
      return task.assignRun(RUN, LINE);
    case 'its line started it, and a person answered it meanwhile':
      return task
        .assignRun(RUN, LINE)
        .putToAPerson(RUN, notedBy(Voice.station(RUN), 'Drain the queue?'))
        .answerAs(
          ANNS_VIEW,
          NotePosition.of(0),
          notedBy(Voice.person(ANN), 'Yes.'),
        );
    case 'a person started it, with the line on hold':
      return task
        .heldOnMessage(
          null,
          {
            id: HoldId.of('hold_1'),
            members: TeamMembers.of([ANN]),
            line: LINE,
            currentRunStarted: false,
            at: NOW,
          },
          notedBy(Voice.person(ANN), 'Flatten the cards, then carry on.'),
          BUILD,
          ANNS_VIEW,
        )
        .assignRun(RUN, LINE)
        .acknowledgeUpTo(RUN, NotePosition.of(1), NOW);
  }
};

const factsOf = (turn: History['turn']): TurnFacts => {
  const handing = (next: string) =>
    turnFacts({
      runId: RUN,
      handover: {
        next,
        note: `The run says: ${turn}.`,
        suggest: '',
        files: [],
      },
      session: 'session_1',
    });

  switch (turn) {
    case 'passes the task on':
      return handing('deploy');
    case 'says that the task is done':
      return handing('done');
    case 'asks a person':
      return handing('review');
    case 'says nothing':
      return turnFacts({ runId: RUN, session: 'session_1' });
    case 'fails':
      return turnFacts({
        runId: RUN,
        outcome: {
          exitCode: 1,
          failure: 'exited',
          message: null,
          githubUnanswered: false,
          stopped: false,
        },
      });
    case 'passes the task on, though asked to stop':
      return { ...handing('deploy'), stopRequested: true };
    case 'says that the task is done, though asked to stop':
      return { ...handing('done'), stopRequested: true };
    case 'asks a person, though asked to stop':
      return { ...handing('review'), stopRequested: true };
    case 'passes the task on, though it failed':
      return {
        ...handing('deploy'),
        outcome: {
          exitCode: 1,
          failure: 'exited',
          message: null,
          githubUnanswered: false,
          stopped: false,
        },
      };
    case 'was stopped':
      return turnFacts({
        runId: RUN,
        stopRequested: true,
        outcome: {
          exitCode: 0,
          failure: null,
          message: null,
          githubUnanswered: false,
          stopped: true,
        },
      });
  }
};

// ---- What the rules say ----

interface Outcome {
  readonly station: string;
  readonly run: string | null;
  readonly asksAPerson: boolean;
  // No agent may answer it, as a person stopped the run.
  readonly asksOnlyPeople: boolean;
  readonly isOnHold: boolean;
  readonly isDone: boolean;
  // How often the task was written, by the turn or by a person.
  readonly writes: number;
  readonly turn: 'kept' | 'finished' | 'resumed';
}

const expectedOf = ({ task, turn, before, amid }: History): Outcome => {
  const isHeld = task === TASKS[2];
  const moved: Outcome = {
    station: 'triage',
    run: null,
    asksAPerson: false,
    asksOnlyPeople: false,
    isOnHold: false,
    isDone: false,
    writes: 1,
    turn: 'finished',
  };

  // Its run has no say any more.
  if (before === 'the task was deleted') {
    return { ...moved, station: 'gone', writes: 0 };
  }
  if (before === 'a person moved the task') {
    return moved;
  }
  // A person who stops the run wants the task to stay, whatever the run handed over.
  const isStoppedAmid =
    amid === 'a person stops the run while the hooks are asked' &&
    !isHeld &&
    turn !== 'says nothing' &&
    turn !== 'fails' &&
    turn !== 'was stopped';
  const isPassing = turn === 'passes the task on' && !isStoppedAmid;
  const isDone = turn === 'says that the task is done' && !isStoppedAmid;

  // The run has not read the answer yet, so what it asks is asked too early.
  if (
    task === TASKS[1] &&
    !isStoppedAmid &&
    (turn === 'asks a person' || turn === 'says nothing')
  ) {
    return {
      station: 'build',
      run: 'run_1',
      asksAPerson: false,
      asksOnlyPeople: false,
      isOnHold: false,
      isDone: false,
      writes: 0,
      turn: 'resumed',
    };
  }
  // The other one wrote first, so this one starts over and finds the run without a task.
  if (amid === 'a person moves the task') {
    return moved;
  }
  if (isPassing || isDone) {
    return {
      // A line ends at the station that says so. A person's hold ends in the last one.
      station: isPassing ? 'deploy' : isHeld ? 'completed' : 'build',
      isDone,
      run: isPassing ? 'run_2' : null,
      asksAPerson: false,
      asksOnlyPeople: false,
      isOnHold: false,
      writes: 1,
      turn: 'finished',
    };
  }
  const isKept =
    !isStoppedAmid && (turn === 'asks a person' || turn === 'says nothing');

  return {
    station: 'build',
    run: isKept ? 'run_1' : null,
    asksAPerson: true,
    asksOnlyPeople:
      isStoppedAmid ||
      turn === 'was stopped' ||
      turn.endsWith('though asked to stop'),
    isOnHold: isHeld,
    isDone: false,
    writes: 1,
    turn: isKept ? 'kept' : 'finished',
  };
};

// ---- The service, with a task and a run in memory ----

const aTurn = ({ task: how, turn, before, amid, trouble }: History) => {
  let stored: Task | null = taskOf(how);
  let writes = 0;
  let run: TurnFacts | null = factsOf(turn);
  let ended: Outcome['turn'] | 'pending' = 'pending';
  let isAmid = false;
  let isToTrouble = true;
  let isToldTooEarly = false;

  const troubles = (kind: History['trouble']): void => {
    if (trouble === kind && isToTrouble) {
      isToTrouble = false;
      throw new Error('the database is gone');
    }
  };
  const save = (saved: Task): void => {
    if (stored?.version !== saved.version) {
      throw new TaskVersionConflictError(saved.id.value);
    }
    stored = Task.rehydrate({ ...saved, version: saved.version + 1 });
    writes += 1;
  };
  const movedByAPerson = (): void => {
    if (stored) {
      save(
        stored.moveTo(
          LINE,
          TRIAGE,
          TaskRank.of('i'),
          notedBy(Voice.person(ANN), 'Not now.'),
          { mover: ANN },
        ),
      );
    }
  };
  const told = (as: Exclude<typeof ended, 'pending'>): void => {
    troubles('the run is not told');
    ended = as;
    run = as === 'kept' && run ? { ...run, turn: 'kept' } : null;
    troubles('the run is told, but Spotlight does not hear so');
  };

  const clock = { now: () => NOW, sleep: async () => {} };
  const runs = partial<RunsPort>({
    keep: async (id, attempt) => {
      if (id.equals(RUN) && attempt === 1) {
        // Kept for a question that the task does not have yet, it would wait for nothing.
        isToldTooEarly ||= stored?.awaitingReview !== true;
        told('kept');
      }
    },
    finish: async (id, attempt) => {
      if (id.equals(RUN) && attempt === 1) {
        told('finished');
      }
    },
    resume: async (id, attempt) => {
      if (!id.equals(RUN) || attempt !== 1) {
        return 'not-resumed';
      }
      told('resumed');

      return 'resumed';
    },
  });
  const dispatches = {
    find: async (id: RunId) =>
      id.equals(RUN)
        ? Dispatch.ordered({
            id: RUN,
            workspaceId: WorkspaceId.of('ws_1'),
            teamId: TeamId.of('team_1'),
            subject: {
              kind: 'task',
              taskId: TaskId.of('task_1'),
              revision: TaskRevision.of(0),
              stationId: BUILD,
              driver: 'line',
            },
            configuredAs: null,
            order: runOrderOf(RUN),
            now: NOW,
          }).enqueuedAsRun()
        : null,
    add: async () => {},
    save: async () => {},
  };
  const dispatching = {
    runIdFor: async () => RunId.of('run_2'),
  };
  const journals = partial<RunJournalReaderPort>({
    attemptsOfRun: async () => [],
  });
  const readings = cannedJournalReadings({ lastWordsIn: () => null });
  const taking: TakeTurn = new TakeTurn(
    partial<RunTurnsPort>({
      turnOf: async (id, attempt) =>
        run?.runId.equals(id) === true && run.attempt === attempt ? run : null,
    }),
    runs,
    dispatches,
    partial<TaskRepository>({
      find: async ({ value }) => (value === 'task_1' ? stored : null),
      save: async (saved) => {
        if (
          !isAmid &&
          (amid === 'a person moves the task' ||
            amid === 'word of the same turn comes again')
        ) {
          isAmid = true;

          if (amid === 'a person moves the task') {
            movedByAPerson();
          } else {
            await taking.take(RUN, 1).catch(() => undefined);
          }
        }
        troubles('the task is not saved');
        save(saved);
      },
    }),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    journals,
    partial<TaskViewsPort>({
      of: async () => partial<TaskViewDto>({ taskId: 'task_1' }),
    }),
    partial<LifecycleHooksPort>({
      before: async () => {
        if (amid === 'a person stops the run while the hooks are asked') {
          run = run && { ...run, stopRequested: true };
        }

        return { kind: 'allowed' };
      },
    }),
    partial<FilesLoader>({ takenIn: async () => {} }),
    new RunRouting(
      { placementsAt: async () => [] },
      dispatching,
      clock,
      pullRequestChecks(),
    ),
    readings,
    resumingWith(runs, dispatches),
    new LineResuming(
      { placementsAt: async () => [] },
      { of: async () => [] },
      dispatching,
      clock,
    ),
    new ClaimEvidence(journals, readings),
  );

  if (before === 'a person moved the task') {
    movedByAPerson();
  }
  if (before === 'the task was deleted') {
    stored = null;
  }

  return {
    // False where it fails, so that word of the turn comes again.
    take: async (): Promise<boolean> =>
      taking.take(RUN, 1).then(
        () => true,
        () => false,
      ),
    outcome: (): Record<keyof Outcome, unknown> => ({
      station: stored?.stationId.value.replace('station_', '') ?? 'gone',
      run: stored?.currentRunId?.value ?? null,
      asksAPerson: stored?.awaitingReview ?? false,
      asksOnlyPeople: Boolean(stored?.pendingAsk?.stoppedAfter),
      isOnHold: stored?.onHold ?? false,
      isDone: stored?.finished ?? false,
      writes,
      turn: isToldTooEarly ? 'kept too early' : ended,
    }),
  };
};

const TRIES = 4;

oracleProperty({
  id: 'work-taken-turns',
  law: {
    statement:
      'However often word of an ended turn comes, and wherever Spotlight fails on the way, the turn counts once. In the end the task moved on, or was put to a person, or its run went on, and the run is told the same: it is finished once the task no longer has it, and is kept only once the task waits with it for a person. A run that failed moves nothing on: a person is asked. A run that was asked to stop is never kept, and its task stays at its station for a person, whatever the run handed over, also when the stop comes while the hooks are asked. The question of such a task is marked as one for people only. A task that a person moved meanwhile stays where they put it.',
    authority:
      "take-turn.service.spec.ts: 'decides a redelivered turn once: the task is asked once and the turn stays kept (R5, R6)', 'keeps the turn on redelivery after the task was saved but before the run was kept (R6)' and 'resumes the run at once, asking nothing, when messages came in during the turn (R1)'.",
    limits:
      'One task on one line, one trouble, and word of the turn until Spotlight takes it, and once more. A person who moves the task at the very moment that its run goes on is left out: the move ends that run itself. Who may answer after a stop is in work-stopped-answers, what the note says in work-handover-ends, and which way a turn goes in work-handover-routes. Hooks allow everything. No task already waits for a person when its run fails or is stopped.',
  },
  owns: [
    'src/contexts/work/application/services/take-turn.service.ts#TakeTurn',
    'src/contexts/work/domain/services/turn-decision.ts#TurnDecision.after',
    'src/contexts/work/application/services/resume-task-run.service.ts#ResumeTaskRun.resume',
  ],
  histories,
  label: ({ task, turn, before, amid, trouble }) =>
    `${task}; the run ${turn}; before: ${before}; amid: ${amid}; trouble: ${trouble}`,
  model: expectedOf,
  driver: noting(async (history: History, observe) => {
    const { take, outcome } = aTurn(history);

    for (let tries = 1; !(await take()); tries += 1) {
      if (tries === TRIES) {
        throw new Error('the turn is never taken');
      }
    }
    await take();
    observe('outcome', outcome());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the turn counts once',
      seen(observations, 'outcome'),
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
      name: 'nothing is said',
      law: 'the turn counts once',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
