// What is left of Insights after a task, a team or a workspace is deleted.
//
//   team 1 deleted  // → everything of team 1's tasks is gone, and nothing else
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import {
  DeleteInsights,
  type InsightsRepositories,
} from '@insights/application/services/delete-insights.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import { TaskFailures } from '@insights/domain/aggregates/task-failures.aggregate';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { TaskOpening } from '@insights/domain/value-objects/task-opening.vo';
import {
  TaskActionsInMemory,
  TaskFailuresInMemory,
} from '@insights/insights.fake-spec';
import {
  endOf,
  inTransaction,
  RunRecordsInMemory,
} from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const TASKS = {
  'task 1': { team: 'team 1', workspace: 'workspace 1' },
  'task 2': { team: 'team 1', workspace: 'workspace 1' },
  'task 3': { team: 'team 2', workspace: 'workspace 1' },
  'task 4': { team: 'team 3', workspace: 'workspace 2' },
} as const;
const TASK_NAMES = ['task 1', 'task 2', 'task 3', 'task 4'] as const;

// More runs of task 2 than one batch of the deletion holds.
const MANY = 200;

const SCOPES = {
  'task 1': DeletionScope.ofTask(
    WorkspaceId.of('workspace 1'),
    TaskId.of('task 1'),
  ),
  // Of another workspace than the task is in.
  'task 4 of workspace 1': DeletionScope.ofTask(
    WorkspaceId.of('workspace 1'),
    TaskId.of('task 4'),
  ),
  'team 1': DeletionScope.ofTeam(
    WorkspaceId.of('workspace 1'),
    TeamId.of('team 1'),
  ),
  'workspace 2': DeletionScope.ofWorkspace(WorkspaceId.of('workspace 2')),
} as const;
const SCOPE_NAMES = [
  'task 1',
  'task 4 of workspace 1',
  'team 1',
  'workspace 2',
] as const satisfies readonly (keyof typeof SCOPES)[];

oracleProperty({
  id: 'insights-deletions',
  law: {
    statement:
      'Deleting a task, team or workspace removes every run, action and failure of its tasks and nothing of any other. It marks what was deleted, and each task that went with its team.',
    authority:
      "insights.subscribers.spec.ts: 'deletes the runs of a deleted team', 'deletes the actions and failures of a deleted task', 'deletes everything of a deleted workspace', and 'records no later ask or action of a task whose team was deleted, whichever came first'.",
    limits:
      'The repositories are in-memory stand-ins. insights-pull-request-owners and insights-station-alerts cover pull requests and alerts.',
  },
  owns: [
    'src/contexts/insights/application/services/delete-insights.service.ts#DeleteInsights.erase',
    'src/contexts/insights/application/services/delete-insights.service.ts#DeleteInsights.runRecords',
    'src/contexts/insights/application/services/delete-insights.service.ts#DeleteInsights.taskActions',
    'src/contexts/insights/application/services/delete-insights.service.ts#DeleteInsights.failures',
    'src/contexts/insights/domain/value-objects/deletion-scope.vo.ts#taskDeletedWith',
  ],
  histories: orders(SCOPE_NAMES),
  label: (scopes) => scopes.join(', then ') || 'nothing deleted',
  resolve: (scopes) => scopes,
  model: (scopes) => {
    const left = TASK_NAMES.filter(
      (each) =>
        !scopes.some(
          (scope) =>
            scope === each ||
            scope === TASKS[each].team ||
            scope === TASKS[each].workspace,
        ),
    );
    // The team's tasks are marked with it, unless they were already gone.
    const marked = TASK_NAMES.filter(
      (each) =>
        (scopes.includes('task 1') && each === 'task 1') ||
        (scopes.includes('team 1') && TASKS[each].team === 'team 1') ||
        (scopes.includes('task 4 of workspace 1') && each === 'task 4'),
    );

    return {
      runs: left,
      many: left.includes('task 2') ? MANY : 0,
      actions: left,
      failures: left,
      marked,
    };
  },
  driver: noting(async (scopes, observe) => {
    const records = new RunRecordsInMemory();
    const taskActions = new TaskActionsInMemory();
    const failures = new TaskFailuresInMemory();
    const deletions = deletionsInMemory();

    for (const task of TASK_NAMES) {
      const taskId = TaskId.of(task);
      const teamId = TeamId.of(TASKS[task].team);
      const workspaceId = WorkspaceId.of(TASKS[task].workspace);
      const end = endOf();

      const runNamed = (name: string) =>
        RunRecord.empty(RunId.of(name), workspaceId).recordEnd(
          RunEnd.of({
            location: RunLocation.of({ ...end.location, teamId, taskId }),
            fingerprint: null,
            agentFingerprint: null,
            agentConfig: end.agentConfig,
            queuedAt: null,
            startedAt: null,
            endedAt: end.endedAt,
            queuedMs: 0,
            runningMs: 0,
            ending: 'completed',
            failure: null,
            runNumber: 1,
          }),
        );

      await records.add(runNamed(task));
      if (task === 'task 2') {
        for (let index = 0; index < MANY; index += 1) {
          await records.add(runNamed(`again ${index}`));
        }
      }
      await taskActions.add(
        TaskActions.empty(taskId, workspaceId).recordOpen(
          TaskOpening.of({
            teamId,
            lineId: end.location.lineId,
            stationId: end.location.stationId,
            by: null,
            at: end.endedAt,
          }),
        ),
      );
      await failures.add(TaskFailures.empty(taskId, workspaceId, teamId));
    }

    const deleting = new DeleteInsights(
      partial<InsightsRepositories>({ records, taskActions, failures }),
      deletions,
      inTransaction,
    );

    for (const name of scopes) {
      await deleting.runRecords(SCOPES[name]);
      await deleting.taskActions(SCOPES[name]);
      await deleting.failures(SCOPES[name]);
    }

    observe('left', {
      runs: TASK_NAMES.filter((each) => records.stored.has(each)),
      many: [...records.stored.keys()].filter((each) =>
        each.startsWith('again'),
      ).length,
      actions: [...taskActions.stored.keys()],
      failures: [...failures.stored.keys()],
      marked: TASK_NAMES.filter((each) =>
        deletions.deleted(
          DeletionScope.ofTask(
            WorkspaceId.of(TASKS[each].workspace),
            TaskId.of(each),
          ),
        ),
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'left',
      'all of it and nothing else',
      seen(observations, 'left'),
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
      law: 'all of it and nothing else',
      history: { enumerated: 1 },
      corrupt: saying('left', 'nothing'),
    },
  ],
});
