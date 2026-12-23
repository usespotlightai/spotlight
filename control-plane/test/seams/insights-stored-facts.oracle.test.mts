// The facts stored of a task's runs, kept up as events arrive in any order.
//
//   pull request opened by task 1, then by task 2  // → the facts of both tasks are built again
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { PullRequestFactsPort } from '@insights/application/ports/pull-request-facts.port';
import type { RunFactsPort } from '@insights/application/ports/run-facts.port';
import {
  DeleteInsights,
  type InsightsRepositories,
} from '@insights/application/services/delete-insights.service';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { ProjectPullRequestFacts } from '@insights/application/services/project-pull-request-facts.service';
import { ProjectRunFacts } from '@insights/application/services/project-run-facts.service';
import { RecordPullRequests } from '@insights/application/services/record-pull-requests.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import type { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { FactOwner } from '@insights/domain/value-objects/fact-owner.vo';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import { TaskActionsInMemory } from '@insights/insights.fake-spec';
import { insightsProjections } from '@insights/presentation/events/insights.projections';
import {
  observedOf,
  TaskChangeShapesInMemory,
} from '@insights/pull-requests.fake-spec';
import {
  endOf,
  inTransaction,
  RunRecordsInMemory,
  TEAM,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { AnnouncingRecords } from './announcing-pull-request-records';
import { noting, orders, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));
const hourOf = (date: Date | null | undefined) => date?.getUTCHours() ?? null;
const PULL = {
  workspaceId: WORKSPACE,
  pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
};
// Two runs of task 1 at one station, and one of task 2.
const RUNS = {
  'run 1': { task: 'task 1', hour: 8 },
  'run 2': { task: 'task 1', hour: 10 },
  'run 3': { task: 'task 2', hour: 9 },
} as const;
const RUN_NAMES = ['run 1', 'run 2', 'run 3'] as const;

const STEPS = [
  'run 1 ended',
  'run 2 ended',
  'run 1 sent back',
  'task 1 opened',
  'pull request of task 1',
  'pull request of task 2',
  'conflicted',
  'merged',
  'task 1 deleted',
] as const;

type Step = (typeof STEPS)[number];

class AnnouncingRuns extends RunRecordsInMemory {
  override async save(record: RunRecord): Promise<void> {
    if (record.isDeleted) {
      this.raised.push(...record.pullEvents());
    }
    await super.save(record);
  }
}

class AnnouncingActions extends TaskActionsInMemory {
  readonly raised: DomainEvent[] = [];

  override async add(taskActions: TaskActions): Promise<void> {
    this.raised.push(...taskActions.pullEvents());
    await super.add(taskActions);
  }

  override async save(taskActions: TaskActions): Promise<void> {
    this.raised.push(...taskActions.pullEvents());
    await super.save(taskActions);
  }
}

const factsInMemory = () => {
  const stored = new Map<string, RunFact>();
  const port = partial<RunFactsPort>({
    lockTasks: async () => undefined,
    put: async (facts) => {
      for (const each of facts) {
        stored.set(each.runId.value, each);
      }
    },
    drop: async (runIds) => {
      for (const each of runIds) {
        stored.delete(each.value);
      }
    },
    runsOfTasks: async (taskIds) =>
      [...stored.values()]
        .filter((each) => taskIds.some((task) => task.equals(each.taskId)))
        .map((each) => each.runId),
    tasksOfRuns: async (runIds) =>
      runIds.flatMap((each) => stored.get(each.value)?.taskId ?? []),
  });

  return { stored, port };
};

const asText = (fact: RunFact | undefined): string =>
  JSON.stringify(fact ?? null);

oracleProperty({
  id: 'insights-stored-facts',
  law: {
    statement:
      'After each event, the stored facts are what building them all again from the records would give: one for each ended run, with who opened its task, what people decided and the state of the task’s pull request. A deleted task has none, whatever arrives after.',
    authority:
      "run-facts.e2e-spec.ts: 'writes a fact when a run ends, and follows every later change', 'takes who opened the task and how it was delivered from their own records', 'finds nothing to repair when every fact matches its run', 'marks a run followed once the station’s next run on its task completes', and 'deletes the facts of the runs it deletes'.",
    limits:
      'The stores are in-memory stand-ins, and events are handled one at a time. Not the state of a pull request once a task that owned it is deleted.',
  },
  owns: [
    'src/contexts/insights/application/services/project-run-facts.service.ts#ProjectRunFacts.ofRuns',
    'src/contexts/insights/application/services/project-run-facts.service.ts#ProjectRunFacts.ofTasks',
    'src/contexts/insights/application/services/project-run-facts.service.ts#ProjectRunFacts.factsOf',
    'src/contexts/insights/application/services/project-run-facts.service.ts#withTaskRecords',
    'src/contexts/insights/presentation/events/insights.projections.ts#ownersOf',
  ],
  histories: orders(STEPS).filter((steps) => steps.length <= 5),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: (steps) => {
    const has = (step: Step) => steps.includes(step);
    const deleted = has('task 1 deleted');
    const owner = has('pull request of task 2')
      ? 'task 2'
      : has('pull request of task 1')
        ? 'task 1'
        : null;

    return RUN_NAMES.filter((run) =>
      run === 'run 3' ? true : has(`${run} ended`) && !deleted,
    ).map((run) => ({
      run,
      openedBy: run !== 'run 3' && has('task 1 opened') ? 'user_ada' : null,
      openedAt: run !== 'run 3' && has('task 1 opened') ? 6 : null,
      // Back at its station, unless Spotlight sent it back over a conflict.
      followedAt:
        run === 'run 1' &&
        has('run 2 ended') &&
        !(has('conflicted') && owner === 'task 1')
          ? 10
          : null,
      // As Maintenance says.
      endedOutside: run === 'run 3' ? 'infrastructure' : null,
      sendBackCause: run === 'run 2' ? 'base-moved' : null,
      correctedAt: run === 'run 1' ? 12 : null,
      decided: run === 'run 1' && has('run 1 sent back') ? 'sent-back' : null,
      pullRequest:
        deleted || owner !== RUNS[run].task
          ? null
          : has('merged')
            ? 'merged'
            : 'open',
    }));
  },
  driver: noting(async (steps, observe) => {
    const records = new AnnouncingRuns();
    const taskActions = new AnnouncingActions();
    const pullRequests = new AnnouncingRecords();
    const shapes = new TaskChangeShapesInMemory();
    const deletions = deletionsInMemory();
    const recorder = new FactRecorder(deletions);
    const projecting = (port: RunFactsPort) =>
      new ProjectRunFacts(
        records,
        taskActions,
        pullRequests,
        port,
        { outsideCauseOf: (stop) => (stop ? 'infrastructure' : null) },
        {
          outsideAmong: async (runs) =>
            new Map(
              runs
                .filter((each) => each.value === 'run 2')
                .map((each) => [each.value, 'base-moved'] as const),
            ),
          faultedAmong: async (runs) =>
            new Map(
              runs
                .filter((each) => each.value === 'run 1')
                .map((each) => [each.value, at(12)] as const),
            ),
        },
        inTransaction,
      );
    const facts = factsInMemory();
    const projections = insightsProjections(
      projecting(facts.port),
      new ProjectPullRequestFacts(
        pullRequests,
        shapes,
        partial<PullRequestFactsPort>({
          put: async () => undefined,
          drop: async () => undefined,
        }),
        inTransaction,
      ),
    );
    const opening = new RecordTaskAction(taskActions, recorder, inTransaction);
    const pulls = new RecordPullRequests(pullRequests, recorder, inTransaction);
    const deleting = new DeleteInsights(
      partial<InsightsRepositories>({ records, taskActions, pullRequests }),
      deletions,
      inTransaction,
    );
    const recorded = (
      name: (typeof RUN_NAMES)[number],
      change: (run: RunRecord) => RunRecord,
    ) =>
      recorder.record(records, {
        owner: FactOwner.of(WORKSPACE, {
          teamId: TEAM,
          taskId: TaskId.of(RUNS[name].task),
        }),
        load: () => records.of(RunId.of(name)),
        fresh: () =>
          RunRecord.empty(
            RunId.of(name),
            WORKSPACE,
            TaskId.of(RUNS[name].task),
          ),
        change,
        deleted: (existing) => existing.delete(),
      });
    const ended = (name: (typeof RUN_NAMES)[number]) =>
      recorded(name, (run) =>
        run.recordEnd(
          endOf({
            taskId: RUNS[name].task,
            endedAt: at(RUNS[name].hour),
            ending: name === 'run 3' ? 'failed' : 'completed',
            failure: name === 'run 3' ? 'runner-lost' : null,
          }),
        ),
      );
    const owned = (task: string, hour: number) =>
      pulls.owned({
        ...PULL,
        taskId: TaskId.of(task),
        teamId: TEAM,
        at: at(hour),
      });
    const deletingTask = async () => {
      const scope = DeletionScope.ofTask(WORKSPACE, TaskId.of('task 1'));

      await deleting.runRecords(scope);
      await deleting.taskActions(scope);
      await deleting.pullRequests(scope);
    };
    const DO: Record<Step, () => Promise<void>> = {
      'run 1 ended': () => ended('run 1'),
      'run 2 ended': () => ended('run 2'),
      'run 1 sent back': () =>
        recorded('run 1', (run) =>
          run.recordAction(
            PersonAction.of('sent-back', at(9), UserId.of('user_ada')),
          ),
        ),
      'task 1 opened': () =>
        opening.opened({
          taskId: 'task 1',
          workspaceId: WORKSPACE.value,
          teamId: TEAM.value,
          lineId: 'line_1',
          stationId: 'station_1',
          by: 'user_ada',
          at: at(6).toISOString(),
        }),
      'pull request of task 1': () => owned('task 1', 7),
      'pull request of task 2': () => owned('task 2', 8),
      conflicted: () =>
        pulls.conflicted({ ...PULL, baseMoved: true, at: at(9) }),
      merged: () =>
        pulls.seen({
          ...PULL,
          observed: observedOf({ state: 'merged', closedAt: at(11) }),
        }),
      'task 1 deleted': deletingTask,
    };
    const settle = async () => {
      const events = [
        ...records.raised.splice(0),
        ...taskActions.raised.splice(0),
        ...pullRequests.announced.splice(0),
      ];

      for (const event of events) {
        for (const each of projections) {
          if (each.matches(event)) {
            await each.project(event);
          }
        }
      }
    };
    const stale: string[] = [];

    await ended('run 3');
    await settle();

    for (const step of steps) {
      await DO[step]();
      await settle();

      const rebuilt = factsInMemory();

      await projecting(rebuilt.port).ofRuns(RUN_NAMES.map(RunId.of));
      stale.push(
        ...RUN_NAMES.filter(
          (run) =>
            asText(facts.stored.get(run)) !== asText(rebuilt.stored.get(run)),
        ).map((run) => `${run} after ${step}`),
      );
    }

    observe(
      'facts',
      RUN_NAMES.flatMap((run) => {
        const fact = facts.stored.get(run);

        return fact
          ? [
              {
                run,
                openedBy: fact.opening?.by?.value ?? null,
                openedAt: hourOf(fact.opening?.at),
                followedAt: hourOf(fact.followedAt),
                endedOutside: fact.endedOutside,
                sendBackCause: fact.sendBackCause,
                correctedAt: hourOf(fact.correctedAt),
                decided: fact.actions.decidingAction?.kind ?? null,
                pullRequest: steps.includes('task 1 deleted')
                  ? null
                  : (fact.pullRequest?.state ?? null),
              },
            ]
          : [];
      }),
    );
    observe('stale', stale);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'facts',
      'the same in any order',
      seen(observations, 'facts'),
      expected,
    ) ??
    differs('stale', 'never out of date', seen(observations, 'stale'), []) ??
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
      law: 'the same in any order',
      history: { enumerated: 1 },
      corrupt: saying('facts', 'nothing'),
    },
    {
      name: 'a fact is out of date',
      law: 'never out of date',
      history: { enumerated: 1 },
      corrupt: saying('stale', ['run 1']),
    },
  ],
});
