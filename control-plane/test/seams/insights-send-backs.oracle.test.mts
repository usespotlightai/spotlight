import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { RecordRunEnding } from '@insights/application/services/record-run-ending.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import { RepairSendBacks } from '@insights/application/services/repair-send-backs.service';
// A person sends a task back with a message, which names no run. Work names the last run that ended before, so
// Insights counts the send-back for that run, even when it hears of the run's end afterwards.
//
//   run 1 ended, run 1 sent back, run 2 sent back, run 2 ended  // → each run was sent back once
//
// Messages did not name their run before. The repair counts those for the run they sent back.
import { TaskActionsInMemory } from '@insights/insights.fake-spec';
import {
  endOf,
  FIRST_CONFIG,
  inTransaction,
  RunRecordsInMemory,
  SET_UP,
} from '@insights/runs.fake-spec';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { WORK_EVENT_MAPPERS } from '@work/application/integration-events/work.event-mappers';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { runSentBackAt } from '@work/domain/services/run-sent-back';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen, sequences } from './histories';

const WORKSPACE = WorkspaceId.of('ws_1');
const AT_STATION = endOf().location;
const ADA = UserId.of('user_ada');
const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

const stationNamed = (
  id: string,
  position: number,
  over: Partial<Parameters<typeof stationOf>[0]>,
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(id.replace('_', '-')),
    name: StationName.of(id),
    position,
    ...over,
  });

const LINE = lineMapOf({
  id: AT_STATION.lineId,
  workspaceId: WORKSPACE,
  teamId: AT_STATION.teamId,
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationNamed('station_0', 0, { kind: 'backlog' }),
    stationNamed(AT_STATION.stationId.value, 1, {
      harness: HarnessId.of('dev'),
      routes: routesOf({ ends: true }),
    }),
    stationNamed('completed_1', 2, { kind: 'completed' }),
  ],
});

// Each run finishes the task, and a message then sends it back.
const RUNS = {
  'run 1': { ends: 9, back: 10 },
  'run 2': { ends: 11, back: 12 },
  'run 3': { ends: 13, back: 14 },
};
const NAMES = ['run 1', 'run 2', 'run 3'] as const;

// What Work and Runs say ended at the station. Run 4 was cancelled before it ran, after run 2 and before its send-back.
const ENDED = [
  ...NAMES.map((name) => ({
    runId: RunId.of(name),
    endedAt: at(RUNS[name].ends),
    onlyCancelled: false,
  })),
  {
    runId: RunId.of('run 4'),
    endedAt: new Date(Date.UTC(2026, 8, 30, 11, 30)),
    onlyCancelled: true,
  },
];

const sendBacks = (): readonly TaskActedOnIntegrationEvent[] => {
  let task = Task.add({
    line: LINE,
    at: AT_STATION.stationId,
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    now: at(8),
    newId: () => AT_STATION.taskId.value,
  });

  for (const name of NAMES) {
    const run = RunId.of(name);
    const body = TaskNoteBody.of('Look again.');

    const worked = task.assignRun(run, LINE);

    // Run 3 leaves without a note, so its task is not finished.
    task = (
      name === 'run 3'
        ? worked.leaveRun(run, at(RUNS[name].ends))
        : worked.finishHere(run, LINE, {
            line: LINE,
            body,
            at: at(RUNS[name].ends),
            voice: Voice.station(run),
          })
    ).receiveMessage(
      null,
      { line: LINE, body, at: at(RUNS[name].back), voice: Voice.person(ADA) },
      null,
      {
        person: ADA,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      },
      runSentBackAt(ENDED, at(RUNS[name].back))?.runId ?? null,
    );
  }

  return task.pullEvents().flatMap((event) =>
    WORK_EVENT_MAPPERS.filter((each) => each.from === event.kind)
      .map((each) => each.map(event, at(15)))
      .filter(
        (each): each is TaskActedOnIntegrationEvent =>
          each?.kind === TASK_ACTED_ON,
      ),
  );
};

const EVENTS = [
  'run 1 ended',
  'run 1 sent back',
  'run 2 ended',
  'run 2 sent back',
  'run 3 ended',
  'run 3 sent back',
] as const;

type Heard = (typeof EVENTS)[number];

const insights = () => {
  const records = new RunRecordsInMemory();
  const taskActions = new TaskActionsInMemory();
  const recorder = new FactRecorder(deletionsInMemory());
  const work = {
    unfinishedRuns: async () => [],
    traced: async () => ({ tasks: [], stations: [], outputs: new Map() }),
    taskRunOf: async () => null,
    chatRunOf: async () => null,
    endedRun: async (runId: RunId) => ({
      runId,
      workspaceId: WORKSPACE,
      teamId: AT_STATION.teamId,
      lineId: AT_STATION.lineId,
      stationId: AT_STATION.stationId,
      taskId: AT_STATION.taskId,
      fingerprint: FIRST_CONFIG,
      agentFingerprint: FIRST_CONFIG,
      runNumber: 1,
      ...SET_UP,
      endedAt: at(
        RUNS[NAMES.find((each) => each === runId.value) ?? 'run 1'].ends,
      ),
    }),
    configsInOrder: async () => [],
  };
  const ending = new RecordRunEnding(work, records, recorder, inTransaction);
  const acting = new RecordRunAction(work, records, recorder, inTransaction);
  const actingOnTask = new RecordTaskAction(
    taskActions,
    recorder,
    inTransaction,
  );
  const acts = sendBacks();

  return {
    records,
    taskActions,
    hears: async (event: Heard, named: boolean): Promise<void> => {
      const index = NAMES.findIndex((each) => event.startsWith(each));

      if (event.endsWith('ended')) {
        await ending.ended({
          runId: NAMES[index] ?? '',
          taskId: AT_STATION.taskId.value,
          stationId: AT_STATION.stationId.value,
          ending: 'completed',
          failure: null,
          drivenByAPerson: false,
        });
        return;
      }

      for (const act of acts.slice(index, index + 1)) {
        await acting.acted(named ? act : { ...act, afterRunId: null });
        await actingOnTask.acted(act);
      }
    },
    kept: () =>
      Promise.all(
        NAMES.map(async (name) => {
          const kept = await records.of(RunId.of(name));

          return {
            ended: kept?.hasEnded ?? false,
            sentBackAt: kept?.actions.decidingAction?.at.getUTCHours() ?? null,
          };
        }),
      ),
  };
};

const sentBackIn = (events: readonly Heard[], name: (typeof NAMES)[number]) =>
  events.includes(`${name} sent back`) ? RUNS[name].back : null;

oracleProperty({
  id: 'insights-send-backs',
  law: {
    statement:
      'A message that sends a task back counts for the last run that ended before it, whatever order Insights hears of the ends and the send-backs in.',
    authority:
      "record-run-action.service.spec.ts: 'attributes an action that names no run to the task’s latest run that ended before it', and 'keeps an action that names a run, received before the run ended'. That Work names the run: decision by leon-liang (GitHub leon-liang), 2026-12-22.",
    limits:
      'Not who may send a message, nor what else it does. Not how Work reads the runs that ended, which send-backs-repair.e2e-spec.ts covers.',
  },
  owns: ['src/contexts/work/domain/services/run-sent-back.ts#runSentBackAt'],
  histories: sequences(EVENTS, 4),
  label: (events) => events.join(', ') || 'nothing',
  resolve: (events) => events,
  model: (events) =>
    NAMES.map((name) => ({
      ended: events.includes(`${name} ended`),
      sentBackAt: sentBackIn(events, name),
    })),
  driver: noting(async (events, observe) => {
    const { hears, kept } = insights();

    for (const event of events) {
      await hears(event, true);
    }

    observe('kept', await kept());
  }),
  check: (_events, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'for the run it sent back',
      seen(observations, 'kept'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the send-back is lost',
      law: 'for the run it sent back',
      history: { enumerated: 1 },
      corrupt: saying('kept', []),
    },
  ],
});

oracleProperty({
  id: 'insights-send-backs-repair',
  law: {
    statement:
      'Once the ends are heard, the repair counts each send-back that named no run for the run it sent back, tells the same changes before it saves them, and then finds nothing more.',
    authority:
      'Decision by leon-liang (GitHub leon-liang), 2026-12-22: send-backs that were lost or counted for the wrong run are corrected.',
    limits:
      'Only send-backs that Work can place for certain. Unclear ones are in send-back-correction.spec.ts, and how Work places them is in send-backs-repair.e2e-spec.ts.',
  },
  owns: [
    'src/contexts/insights/domain/services/send-back-correction.ts#sendBackCorrectionOf',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.withdrawAction',
    'src/contexts/insights/domain/value-objects/run-actions.vo.ts#RunActions.without',
  ],
  histories: sequences(EVENTS, 4),
  label: (events) => events.join(', ') || 'nothing',
  resolve: (events) => events,
  model: (events) =>
    NAMES.map((name) => ({
      ended: true,
      sentBackAt: sentBackIn(events, name),
    })),
  driver: noting(async (events, observe) => {
    const { hears, kept, records, taskActions } = insights();

    for (const event of events) {
      await hears(event, false);
    }
    for (const event of EVENTS.filter((each) => each.endsWith('ended'))) {
      await hears(event, false);
    }

    const repairing = new RepairSendBacks(
      taskActions,
      records,
      {
        byMessage: async (_taskId, sentBack) => {
          const run = runSentBackAt(ENDED, sentBack.at);

          return run && { runId: run.runId, mayBeAnother: false };
        },
      },
      inTransaction,
    );
    const page = { after: null, limit: 10 };
    const before = await kept();
    const told = await repairing.page({ ...page, save: 'none' });
    const untouched = await kept();
    const saved = await repairing.page({ ...page, save: 'clear' });

    observe('kept', await kept());
    observe('telling', {
      changes: before.filter(
        (each, index) => each.sentBackAt !== untouched[index]?.sentBackAt,
      ).length,
      otherwise: JSON.stringify(told) === JSON.stringify(saved) ? 0 : 1,
      again: (await repairing.page({ ...page, save: 'clear' })).corrected
        .length,
    });
  }),
  check: (_events, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'for the run it sent back',
      seen(observations, 'kept'),
      expected,
    ) ??
    differs(
      'telling',
      'tells before it saves, and saves once',
      seen(observations, 'telling'),
      { changes: 0, otherwise: 0, again: 0 },
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the send-back stays lost',
      law: 'for the run it sent back',
      history: { enumerated: 1 },
      corrupt: saying('kept', []),
    },
    {
      name: 'telling changes a record',
      law: 'tells before it saves, and saves once',
      history: { enumerated: 1 },
      corrupt: saying('telling', { changes: 1, otherwise: 0, again: 0 }),
    },
  ],
});
