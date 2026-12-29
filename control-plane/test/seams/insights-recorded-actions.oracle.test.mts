// What Insights keeps of an action a person took after a run, whether it knows the run yet or not.
//
//   dismissed linear after run 1, before run 1 ended  // → kept with run 1, for when it ends
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { EndedRun, WorkPort } from '@insights/application/ports/work.port';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordRunAction } from '@insights/application/services/record-run-action.service';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import {
  endedRecord,
  inTransaction,
  RunRecordsInMemory,
  TEAM,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));
const TASK = TaskId.of('task_1');

const ACTIONS = ['accepted', 'dismissed', 'danced'] as const;
const DELETED = ['nothing', 'the task', 'the team'] as const;
// Whether Insights has the run, and whether Work can still say which team it was of.
const KNOWN = [
  { stored: true, inWork: true },
  { stored: true, inWork: false },
  { stored: false, inWork: true },
] as const;

const keptOf = (action: (typeof ACTIONS)[number]) => ({
  run: 'run_1',
  decided: action === 'accepted' ? 'accepted' : null,
  by: action === 'accepted' ? 'user_ada' : null,
  dismissed: action === 'dismissed' ? ['linear create_issue'] : [],
});

oracleProperty({
  id: 'insights-recorded-actions',
  law: {
    statement:
      'An action is kept with the run it names, even before Insights knows that run, with who took it and the tool it dismissed. One that names no run needs a run that had ended. An action Insights does not know changes nothing. Nothing is kept of a deleted task or team, and a run of it still stored is deleted.',
    authority:
      "record-run-action.service.spec.ts: 'keeps an action that names a run, received before the run ended', 'keeps the person who took the run’s deciding action', 'notes the tool a person dismissed on the run that asked, once however often it is received', 'ignores an action that names no run when the task has no ended run', 'ignores an action it does not know', and 'keeps no action on a run of a team that was deleted'. station-insights.e2e-spec.ts: 'records nothing of a task whose events arrive while its deletion is under way, once the deletion commits'.",
    limits:
      'One run. Which run an unnamed action belongs to is a law of its own.',
  },
  owns: [
    'src/contexts/insights/application/services/record-run-action.service.ts#RecordRunAction.acted',
    'src/contexts/insights/application/services/fact-recorder.service.ts#FactRecorder.record',
  ],
  histories: ACTIONS.flatMap((action) =>
    DELETED.flatMap((deleted) =>
      KNOWN.flatMap((known) =>
        [true, false].map((named) => ({ action, deleted, named, ...known })),
      ),
    ),
  ),
  label: ({ action, deleted, named, stored, inWork }) =>
    `${action} after ${named ? 'run 1' : 'a run it does not name'}; run 1 ${stored ? 'ended' : 'not heard of'}${inWork ? '' : ', gone from Work'}; ${deleted} deleted`,
  resolve: (history) => history,
  model: ({ action, deleted, named, stored }) => {
    if (action === 'danced') {
      return stored ? [keptOf(action)] : [];
    }

    return deleted === 'nothing' && (stored || named) ? [keptOf(action)] : [];
  },
  driver: noting(
    async ({ action, deleted, named, stored, inWork }, observe) => {
      const records = new RunRecordsInMemory();
      const deletions = deletionsInMemory();

      if (stored) {
        await records.add(endedRecord('run_1', { endedAt: at(9) }));
      }
      if (deleted !== 'nothing') {
        await deletions.markDeleted(
          deleted === 'the task'
            ? DeletionScope.ofTask(WORKSPACE, TASK)
            : DeletionScope.ofTeam(WORKSPACE, TEAM),
        );
      }

      await new RecordRunAction(
        partial<WorkPort>({
          endedRun: async (runId) =>
            inWork
              ? partial<EndedRun>({
                  runId,
                  workspaceId: WORKSPACE,
                  teamId: TEAM,
                  taskId: TASK,
                })
              : null,
        }),
        records,
        new FactRecorder(deletions),
        inTransaction,
      ).acted({
        taskId: TASK.value,
        workspaceId: WORKSPACE.value,
        stationId: 'station_1',
        action,
        by: 'user_ada',
        afterRunId: named ? 'run_1' : null,
        at: at(11).toISOString(),
        tool: 'create_issue',
        server: 'linear',
      });

      observe(
        'kept',
        [...records.stored.values()].map((run) => ({
          run: run.runId.value,
          decided: run.actions.decidingAction?.kind ?? null,
          by: run.actions.decidingAction?.by.value ?? null,
          dismissed: run.dismissals.map(
            (each) => `${each.server} ${each.tool}`,
          ),
        })),
      );
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'with the run it names',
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
      name: 'nothing is told',
      law: 'with the run it names',
      history: { enumerated: 1 },
      corrupt: saying('kept', 'nothing'),
    },
  ],
});
