// What Insights keeps of the change a run left on its task, as it hears of it and of deletions.
//
//   a stack of api, a stack of web  // → both
//   the team deleted, a stack       // → nothing
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { WorkPort } from '@insights/application/ports/work.port';
import {
  DeleteInsights,
  type InsightsRepositories,
} from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordChangeShape } from '@insights/application/services/record-change-shape.service';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { TaskChangeShapesInMemory } from '@insights/pull-requests.fake-spec';
import { inTransaction, TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const TASK = TaskId.of('task_1');
const AT = new Date(Date.UTC(2026, 8, 30, 9));

// Who each stack says it is of. The run it names is one of task_1.
const STACKS = {
  'a stack of api': { repository: 'api' },
  'a stack of web': { repository: 'web' },
  'one for another task': { taskId: 'task_2' },
  'one for no task': { taskId: null },
  'one for another workspace': { workspaceId: 'ws_2' },
  'one of an unknown run': { runId: 'run_2' },
} as const;
const DELETED = {
  'the task deleted': DeletionScope.ofTask(WORKSPACE, TASK),
  'the team deleted': DeletionScope.ofTeam(WORKSPACE, TEAM),
} as const;

type Stack = keyof typeof STACKS;
// Noted as deleted, with its stacks still to be deleted.
const MARKED = 'the task noted as deleted';
type Event = Stack | keyof typeof DELETED | typeof MARKED;

const EVENTS = [
  'a stack of api',
  'a stack of web',
  'one for another task',
  'one for no task',
  'one for another workspace',
  'one of an unknown run',
  'the task deleted',
  'the team deleted',
  MARKED,
] as const satisfies readonly Event[];

const isStack = (event: Event): event is Stack => event in STACKS;

const stackOf = (
  name: Stack,
): {
  readonly repository?: string;
  readonly taskId?: string | null;
  readonly workspaceId?: string;
  readonly runId?: string;
} => STACKS[name];

oracleProperty({
  id: 'insights-recorded-shapes',
  law: {
    statement:
      'Insights keeps the stack a run left for each repository, when the run is known and is of the task and workspace the stack names. Once the task or its team is deleted, it keeps none, also of stacks it hears of later.',
    authority:
      "record-pull-requests.service.spec.ts: 'records the shape of a run that has not ended, one for each repository', 'records no shape for a run of another task', and 'records no shape for a deleted team'. insights.subscribers.spec.ts: 'records no cohorts a change stack claims for another task or workspace than its run’s' and 'records nothing more of a task received after it was deleted, whichever deletion came first'.",
    limits: 'One stack for each repository, heard of at one moment.',
  },
  owns: [
    'src/contexts/insights/application/services/record-change-shape.service.ts#RecordChangeShape.shaped',
    'src/contexts/insights/application/services/fact-recorder.service.ts#FactRecorder.record',
  ],
  histories: sequences(EVENTS, 4),
  label: (events) => events.join('; ') || 'nothing',
  resolve: (events) => events,
  model: (events) => {
    const kept = (stack: Stack) =>
      events.every(isStack) && events.includes(stack) ? 1 : 0;

    return {
      api: kept('a stack of api'),
      web: kept('a stack of web'),
      others: 0,
    };
  },
  driver: noting(async (events, observe) => {
    const shapes = new TaskChangeShapesInMemory();
    const deletions = deletionsInMemory();
    const recording = new RecordChangeShape(
      partial<WorkPort>({
        taskRunOf: async (runId) =>
          runId.value === 'run_1'
            ? {
                runId: RunId.of('run_1'),
                workspaceId: WORKSPACE,
                teamId: TEAM,
                taskId: TASK,
              }
            : null,
      }),
      shapes,
      new FactRecorder(deletions),
      inTransaction,
    );
    const deleting = new DeleteInsights(
      partial<InsightsRepositories>({ shapes }),
      deletions,
      inTransaction,
    );

    // The next stack it hears of finds the task deleted.
    for (const event of events.includes(MARKED)
      ? [...events, 'a stack of api' as const]
      : events) {
      if (event === MARKED) {
        await deletions.markDeleted(DELETED['the task deleted']);
        continue;
      }
      if (!isStack(event)) {
        await deleting.changeShapes(DELETED[event]);
        continue;
      }
      const stack = stackOf(event);

      await recording.shaped({
        runId: stack.runId ?? 'run_1',
        taskId: stack.taskId === undefined ? TASK.value : stack.taskId,
        workspaceId: stack.workspaceId ?? WORKSPACE.value,
        shape: {
          repository: stack.repository ?? 'other',
          stackStartedAt: AT,
          at: AT,
          changeTitles: [event],
          changeIntents: ['feature'],
        },
      });
    }

    const kept = [...shapes.stored.values()].flatMap((each) =>
      each.shapes.map((shape) => shape.repository),
    );

    observe('kept', {
      api: kept.filter((each) => each === 'api').length,
      web: kept.filter((each) => each === 'web').length,
      others: kept.filter((each) => each === 'other').length,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'one stack for each repository, and none once deleted',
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
      law: 'one stack for each repository, and none once deleted',
      history: { enumerated: 1 },
      corrupt: saying('kept', 'nothing'),
    },
  ],
});
