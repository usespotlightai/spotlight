// What Insights keeps of a task: how it opened, what it asked, what an agent answered, what people did and what failed. Each comes from its
// own event, in any order and more than once, and the task or its team can be deleted in between.
//
//   sent back at 12, accepted at 11  // → accepted, sent back
//   team deleted, sent back at 12    // → nothing
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import {
  DeleteInsights,
  type InsightsRepositories,
} from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import { RecordTaskFailure } from '@insights/application/services/record-task-failure.service';
import type { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import {
  TaskActionsInMemory,
  TaskFailuresInMemory,
} from '@insights/insights.fake-spec';
import { inTransaction, TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

class AnnouncingTaskActions extends TaskActionsInMemory {
  readonly told: string[] = [];
  // How often it was saved as it already was.
  idle = 0;

  override async add(taskActions: TaskActions): Promise<void> {
    this.told.push(...taskActions.pullEvents().map((each) => each.kind));
    await super.add(taskActions);
  }

  override async save(taskActions: TaskActions): Promise<void> {
    if (
      !taskActions.isDeleted &&
      JSON.stringify(taskActions) ===
        JSON.stringify(await this.of(taskActions.taskId))
    ) {
      this.idle += 1;
    }
    this.told.push(...taskActions.pullEvents().map((each) => each.kind));
    await super.save(taskActions);
  }
}

const TASK = TaskId.of('task_1');
const hour = (at: number): string =>
  new Date(Date.UTC(2026, 8, 30, at)).toISOString();

const HEARD = {
  taskId: TASK.value,
  workspaceId: WORKSPACE.value,
  teamId: TEAM.value,
  lineId: 'line_1',
  stationId: 'station_1',
};

const EVENTS = [
  'opened at 9',
  'asked at 10',
  'an agent answered at 10:30',
  'accepted at 11',
  'sent back at 12',
  'failed at 10',
  'failed at 13',
  'task deleted',
  'team deleted',
  // Its records are not erased yet.
  'team marked deleted',
] as const;

type Event = (typeof EVENTS)[number];

const deletes = (event: Event): boolean => event.endsWith('deleted');

// Failures heard before the team was marked stay until it is erased or another arrives.
const failuresLeft = (events: readonly Event[]): boolean =>
  !events.includes('task deleted') &&
  !events.includes('team deleted') &&
  !events
    .slice(events.indexOf('team marked deleted'))
    .some((each) => each.startsWith('failed'));

oracleProperty({
  id: 'insights-task-records',
  law: {
    statement:
      'Insights keeps how a task opened, and each thing it asked, an agent answered, a person did or that failed, once and the oldest first, whatever order it hears of them in. Once it hears that the task or its team is deleted, it keeps nothing of the task, also when it hears more afterwards. How a task opened can be the last it hears. It announces once that it learned how the task opened, and marks the task itself deleted once it knows that its team is. Hearing something again saves nothing.',
    authority:
      "task-actions.aggregate.spec.ts: 'keeps asks and actions in time order, however they are received', and 'keeps each ask and action once, however often it is received'. task-failures.aggregate.spec.ts: 'keeps every raise and repeat, the oldest first', and 'keeps a failure received twice once'. record-run-memories.service.spec.ts: 'keeps nothing for a task that was deleted, and lets go of what it stored'.",
    limits:
      'Until it hears how a task opened, Insights does not know its team, so it still keeps what it heard of a task whose team is deleted. Not two openings of one task, nor events of the same kind at the same moment. Not a workspace that is deleted, nor two changes saved at once.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/task-actions.aggregate.ts#TaskActions.recordOpen',
    'src/contexts/insights/domain/aggregates/task-actions.aggregate.ts#TaskActions.recordAction',
    'src/contexts/insights/domain/aggregates/task-actions.aggregate.ts#TaskActions.asked',
    'src/contexts/insights/domain/aggregates/task-actions.aggregate.ts#TaskActions.handled',
    'src/contexts/insights/domain/aggregates/task-failures.aggregate.ts#TaskFailures.raise',
    'src/contexts/insights/application/services/fact-recorder.service.ts#FactRecorder.record',
    'src/contexts/insights/application/services/fact-recorder.service.ts#FactRecorder.refuses',
  ],
  histories: sequences(EVENTS, 4),
  label: (events) => events.join(', ') || 'nothing',
  resolve: (events) => events,
  model: (events) => {
    const kept = events.some(deletes)
      ? []
      : EVENTS.filter((each) => events.includes(each));

    const failed = events.some(deletes) && !failuresLeft(events) ? [] : events;

    return {
      idle: 0,
      opened: events.some(deletes) ? null : 9,
      markedDeleted: events.some(deletes),
      learnedOpening:
        !events.some(deletes) ||
        (events.includes('opened at 9') &&
          events.indexOf('opened at 9') < events.findIndex(deletes))
          ? 1
          : 0,
      asked: kept.includes('asked at 10') ? [10] : [],
      answeredByAgent: kept.includes('an agent answered at 10:30') ? [10] : [],
      acted: [
        ...(kept.includes('accepted at 11') ? [11] : []),
        ...(kept.includes('sent back at 12') ? [12] : []),
      ],
      failed: [
        ...(failed.includes('failed at 10') ? [10] : []),
        ...(failed.includes('failed at 13') ? [13] : []),
      ],
    };
  },
  driver: noting(async (events, observe) => {
    const taskActions = new AnnouncingTaskActions();
    const failures = new TaskFailuresInMemory();
    const deletions = deletionsInMemory();
    const recorder = new FactRecorder(deletions);
    const acting = new RecordTaskAction(taskActions, recorder, inTransaction);
    const failing = new RecordTaskFailure(failures, recorder, inTransaction);
    const deleting = new DeleteInsights(
      partial<InsightsRepositories>({ taskActions, failures }),
      deletions,
      inTransaction,
    );
    const acted = (action: string, at: number) =>
      acting.acted({ ...HEARD, action, by: 'user_ada', at: hour(at) });
    const failed = (at: number) =>
      failing.failed({
        ...HEARD,
        runId: 'run_1',
        source: 'run',
        code: 'timed-out',
        occurrences: 1,
        drivenByAPerson: false,
        at: hour(at),
      });
    const deleted = async (scope: DeletionScope) => {
      await deleting.taskActions(scope);
      await deleting.failures(scope);
    };

    const hears: Readonly<Record<Event, () => Promise<void>>> = {
      'opened at 9': () => acting.opened({ ...HEARD, by: null, at: hour(9) }),
      'asked at 10': () =>
        acting.asked({
          ...HEARD,
          drivenByAPerson: false,
          runAsked: true,
          runId: 'run_1',
          agentFirst: true,
          at: hour(10),
        }),
      'an agent answered at 10:30': () =>
        acting.answeredByAgent({
          ...HEARD,
          askedAt: hour(10),
          at: new Date(+new Date(hour(10)) + 30 * 60_000).toISOString(),
        }),
      'accepted at 11': () => acted('accepted', 11),
      'sent back at 12': () => acted('sent-back', 12),
      'failed at 10': () => failed(10),
      'failed at 13': () => failed(13),
      'task deleted': () => deleted(DeletionScope.ofTask(WORKSPACE, TASK)),
      'team deleted': () => deleted(DeletionScope.ofTeam(WORKSPACE, TEAM)),
      'team marked deleted': () =>
        deletions.markDeleted(DeletionScope.ofTeam(WORKSPACE, TEAM)),
    };

    for (const event of events) {
      await hears[event]();
    }
    // Its delivery is retried until it arrives.
    await hears['opened at 9']();

    const actions = await taskActions.of(TASK);
    const hours = (kept: readonly { readonly at: Date }[] | undefined) =>
      (kept ?? []).map((each) => each.at.getUTCHours());

    observe('kept', {
      idle: taskActions.idle,
      opened: actions?.opening?.at.getUTCHours() ?? null,
      markedDeleted: deletions.deleted(DeletionScope.ofTask(WORKSPACE, TASK)),
      learnedOpening: taskActions.told.filter(
        (each) => each === 'task-actions.opening-recorded',
      ).length,
      asked: hours(actions?.asks),
      answeredByAgent: hours(
        actions?.questionHandlings.flatMap((each) =>
          each.answeredAt ? [{ at: each.answeredAt }] : [],
        ),
      ),
      acted: hours(actions?.actions),
      failed: hours((await failures.of(TASK))?.occurrences),
    });
  }),
  check: (_events, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'each once, the oldest first, and nothing once deleted',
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
      name: 'nothing is read',
      law: 'each once, the oldest first, and nothing once deleted',
      history: { enumerated: 1 },
      corrupt: saying('kept', null),
    },
  ],
});
