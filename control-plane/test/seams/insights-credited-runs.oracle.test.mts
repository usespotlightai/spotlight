// Which run an action belongs to when it names none: the latest one that had ended at that station.
//
//   run a ended at 9, run b at 10, accepted at 11  // → run b
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { WorkPort } from '@insights/application/ports/work.port';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import {
  endedRecord,
  inTransaction,
  RunRecordsInMemory,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

const RUNS = {
  'ended at 9': endedRecord('ended at 9', { endedAt: at(9) }),
  'ended at 10': endedRecord('ended at 10', { endedAt: at(10) }),
  'ended at 12': endedRecord('ended at 12', { endedAt: at(12) }),
  'cancelled at 10 before it ran': endedRecord(
    'cancelled at 10 before it ran',
    { endedAt: at(10), ending: 'cancelled' },
  ),
  'ended elsewhere at 10': endedRecord('ended elsewhere at 10', {
    endedAt: at(10),
    stationId: 'station_2',
  }),
  'not ended': RunRecord.empty(RunId.of('not ended'), WORKSPACE),
} as const;

type Name = keyof typeof RUNS;

const NAMES = [
  'ended at 9',
  'ended at 10',
  'ended at 12',
  'cancelled at 10 before it ran',
  'ended elsewhere at 10',
  'not ended',
] as const satisfies readonly Name[];

oracleProperty({
  id: 'insights-credited-runs',
  law: {
    statement:
      'An action that names no run belongs to the latest run at the station it was taken at that had ended by then, in whatever order the runs are kept. A run cancelled before it ran is passed over. Without such a run, nothing is kept.',
    authority:
      "record-run-action.service.spec.ts: 'attributes an action that names no run to the task’s latest run that ended before it', 'attributes an action that names no run to the latest run at the station the task was acted on at', 'attributes no action to a run cancelled before it ran', and 'ignores an action that names no run when the task has no ended run'.",
    limits: 'Not two runs that ended at the same moment, nor a deleted task.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.creditedWithActionAt',
    'src/contexts/insights/application/services/record-run-action.service.ts#RecordRunAction.acted',
  ],
  histories: orders(NAMES).filter((names) => names.length <= 4),
  label: (names) => names.join('; ') || 'no runs',
  resolve: (names) => names,
  model: (names) => {
    const credited = (['ended at 10', 'ended at 9'] as const).find((each) =>
      names.includes(each),
    );

    return { acted: credited ? [credited] : [], kept: names.length };
  },
  driver: noting(async (names, observe) => {
    const records = new RunRecordsInMemory();

    for (const name of names) {
      await records.add(RUNS[name]);
    }

    await new RecordRunAction(
      partial<WorkPort>({}),
      records,
      new FactRecorder(deletionsInMemory()),
      inTransaction,
    ).acted({
      taskId: 'task_1',
      workspaceId: WORKSPACE.value,
      stationId: 'station_1',
      action: 'accepted',
      by: 'user_ada',
      afterRunId: null,
      at: at(11).toISOString(),
      tool: null,
      server: null,
    });

    observe('credited', {
      acted: [...records.stored.values()]
        .filter((each) => each.actions.decidingAction !== null)
        .map((each) => each.runId.value),
      kept: records.stored.size,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'credited',
      'the latest run that had ended there',
      seen(observations, 'credited'),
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
      name: 'nothing is told',
      law: 'the latest run that had ended there',
      history: { enumerated: 1 },
      corrupt: saying('credited', 'nothing'),
    },
  ],
});
