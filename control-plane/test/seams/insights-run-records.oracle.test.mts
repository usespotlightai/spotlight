// What Insights keeps of a run, whatever order the events about it arrive in. Each comes from its own
// subscriber, so the run's end can be the last to arrive, and any of them can arrive twice.
//
//   accepted at 11, sent back at 10, ended  // → sent back: the first a person did
//   checks passed, checks failed before     // → passed: the later stack counts
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordAskingRun } from '@insights/application/services/record-asking-run.service';
import { RecordChangeChecks } from '@insights/application/services/record-change-checks.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { RecordRunEnding } from '@insights/application/services/record-run-ending.service';
import { RecordSupersededRun } from '@insights/application/services/record-superseded-run.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import {
  endOf,
  FIRST_CONFIG,
  inTransaction,
  RunRecordsInMemory,
  SET_UP,
} from '@insights/runs.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const AT_STATION = endOf().location;
const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

const CHECKS = {
  'checks failed': { stack: 7, passed: false },
  'later checks skipped': { stack: 8, passed: null },
  'later checks passed': { stack: 8, passed: true },
} as const;
const ACTIONS = {
  'sent back': { action: 'sent-back', hour: 10 },
  accepted: { action: 'accepted', hour: 11 },
  answered: { action: 'answered', hour: 9 },
  'answered again': { action: 'answered', hour: 12 },
} as const;

const EVENTS = [
  'ended',
  'superseded',
  'asked',
  'checks failed',
  'later checks skipped',
  'later checks passed',
  'sent back',
  'accepted',
  'answered',
  'answered again',
] as const;

type Event = (typeof EVENTS)[number];

const isCheck = (event: Event): event is keyof typeof CHECKS => event in CHECKS;
const isAction = (event: Event): event is keyof typeof ACTIONS =>
  event in ACTIONS;

const WORK = {
  unfinishedRuns: async () => [],
  traced: async () => ({ tasks: [], stations: [], outputs: new Map() }),
  taskRunOf: async () => null,
  chatRunOf: async () => null,
  endedRun: async () => ({
    runId: RUN,
    workspaceId: WORKSPACE,
    teamId: AT_STATION.teamId,
    lineId: AT_STATION.lineId,
    stationId: AT_STATION.stationId,
    taskId: AT_STATION.taskId,
    fingerprint: FIRST_CONFIG,
    agentFingerprint: FIRST_CONFIG,
    runNumber: 1,
    ...SET_UP,
    endedAt: at(8),
  }),
  configsInOrder: async () => [],
};

oracleProperty({
  id: 'insights-run-records',
  law: {
    statement:
      'Insights keeps the same of a run in whatever order and however often it is told: that it ended, was superseded and asked; the verdict of its latest stack, a real one over a skipped one; the first deciding action a person took after it, and the first answer beside it. It announces the end once.',
    authority:
      "run-record.aggregate.spec.ts: 'ends as superseded when told so before its end was received', 'takes a real verdict over a skipped check, in either order', 'takes the verdict of a later handover in the same run', 'counts the first deciding action a person took after it, in whatever order it receives what they did' and 'records once that it asked a person'; record-run-ending.service.spec.ts: 'changes nothing when told again that the run ended'; record-run-action.service.spec.ts: 'keeps an action that names a run, received before the run ended'.",
    limits:
      'Only actions that name their run, as Work now names it for messages; insights-send-backs covers those. Not usage, memories, tools or where the run passed its task.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordEnd',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.supersededByItsTask',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordAsked',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordCheck',
    'src/contexts/insights/domain/value-objects/run-actions.vo.ts#RunActions.with',
  ],
  histories: sequences(EVENTS, 4),
  label: (events) => events.join(', ') || 'nothing',
  resolve: (events) => events,
  model: (events) => {
    const told = (event: Event): boolean => events.includes(event);

    return {
      ended: told('ended'),
      superseded: told('superseded'),
      asked: told('asked'),
      checks: told('later checks passed')
        ? 'passed'
        : told('later checks skipped')
          ? 'skipped'
          : told('checks failed')
            ? 'failed'
            : null,
      decided: told('sent back')
        ? 'sent-back'
        : told('accepted')
          ? 'accepted'
          : null,
      answeredAt: told('answered') ? 9 : told('answered again') ? 12 : null,
      announcedEnds: told('ended') ? 1 : 0,
    };
  },
  driver: noting(async (events, observe) => {
    const records = new RunRecordsInMemory();
    const recorder = new FactRecorder(deletionsInMemory());
    const ending = new RecordRunEnding(WORK, records, recorder, inTransaction);
    const superseding = new RecordSupersededRun(
      records,
      recorder,
      inTransaction,
    );
    const asking = new RecordAskingRun(records, recorder, inTransaction);
    const checking = new RecordChangeChecks(records, recorder, inTransaction);
    const acting = new RecordRunAction(WORK, records, recorder, inTransaction);
    const { taskId, stationId } = AT_STATION;

    for (const event of events) {
      if (isCheck(event)) {
        const { stack, passed } = CHECKS[event];

        await checking.checked(
          RUN,
          WORKSPACE,
          taskId,
          { repository: 'api', startedAt: at(stack) },
          passed,
          at(stack),
        );
      } else if (isAction(event)) {
        const { action, hour } = ACTIONS[event];

        await acting.acted({
          taskId: taskId.value,
          workspaceId: WORKSPACE.value,
          stationId: stationId.value,
          action,
          by: 'user_ada',
          afterRunId: RUN.value,
          at: at(hour).toISOString(),
          tool: null,
          server: null,
        });
      } else if (event === 'ended') {
        await ending.ended({
          runId: RUN.value,
          taskId: taskId.value,
          stationId: stationId.value,
          ending: 'completed',
          failure: null,
          drivenByAPerson: false,
        });
      } else if (event === 'superseded') {
        await superseding.superseded(RUN, WORKSPACE, taskId, at(9));
      } else {
        await asking.asked({
          runId: RUN,
          workspaceId: WORKSPACE,
          taskId,
          drivenByAPerson: false,
          runAsked: true,
          agentFirst: false,
        });
      }
    }

    const kept = await records.of(RUN);

    observe('kept', {
      ended: kept?.hasEnded ?? false,
      superseded: kept?.superseded ?? false,
      asked: kept?.asked ?? false,
      checks: kept?.checks ?? null,
      decided: kept?.actions.decidingAction?.kind ?? null,
      answeredAt: kept?.actions.answer?.at.getUTCHours() ?? null,
      announcedEnds: records.raised.filter(
        (each) => each.kind === 'run-record.ended',
      ).length,
    });
  }),
  check: (_events, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'the same in any order',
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
      name: 'the end is lost',
      law: 'the same in any order',
      history: { enumerated: 1 },
      corrupt: saying('kept', {}),
    },
  ],
});

const TASKS = ['its own task', 'another task'] as const;

oracleProperty({
  id: 'insights-run-ends-on-its-task',
  law: {
    statement:
      'A run Insights knows the task of ends on that task, or not at all.',
    authority:
      "RunRecord.rehydrate and assertSameTask, which refuse any other: 'must end on its own task'.",
    limits: 'Not a run whose task nothing named before it ended.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordEnd',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.assertSameTask',
  ],
  histories: TASKS,
  label: (task) => `ends on ${task}`,
  resolve: (task) => task,
  model: (task) => (task === 'its own task' ? 'ended' : 'InvalidOutcomeError'),
  driver: noting((task, observe) => {
    const known = RunRecord.empty(RUN, WORKSPACE, AT_STATION.taskId);
    const end = endOf(task === 'its own task' ? {} : { taskId: 'task_2' });

    try {
      observe('end', known.recordEnd(end).hasEnded ? 'ended' : 'open');
    } catch (error) {
      observe(
        'end',
        error instanceof Error ? error.constructor.name : 'thrown',
      );
    }
  }),
  check: (_task, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('end', 'its own task', seen(observations, 'end'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it ends on another task',
      law: 'its own task',
      history: { enumerated: 1 },
      corrupt: saying('end', 'ended'),
    },
  ],
});
