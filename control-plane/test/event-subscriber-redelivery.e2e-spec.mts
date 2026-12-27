import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { LEASE_MS } from '@platform/events/event-delivery';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { CompleteRunHandler } from '@runs/application/commands/handlers/complete-run.handler';
import { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type { ContentHashPort } from '@runs/application/ports/content-hash.port';
import type { HarnessFailuresPort } from '@runs/application/ports/harness-failures.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { PrepareFailuresPort } from '@runs/application/ports/prepare-failures.port';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import type { RunFileSources } from '@runs/application/services/run-file-sources.service';
import { Runs } from '@runs/application/services/runs.service';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { DrizzleRunUsages } from '@runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { oracleProperty } from '@tanstack/oracles';
import { CancelDetachedRun } from '@work/application/events/handlers/cancel-detached-run.handler';
import { DispatchRunEndings } from '@work/application/events/handlers/dispatch-run-endings.handler';
import {
  requestedBy,
  runCancelled,
  runEnded,
  runExhausted,
  runFailed,
} from '@work/application/ports/runs.fake-spec';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { DrizzleDispatchRepository } from '@work/infrastructure/persistence/drizzle/repositories/dispatch.repository';
import fc from 'fast-check';
import { afterAll, beforeAll } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { judgedBy } from './support/laws.mjs';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';
import { eq } from './support/sql';

const START = new Date('2026-11-01T09:00:00.000Z').getTime();
const REDELIVERED_AFTER_MS = LEASE_MS + 1_000;
const HOLDER = 'runner_holder';
const RUNS = 60;

interface Step {
  readonly event: number;
  readonly atOnce: boolean;
}

interface Delivery extends Step {
  readonly at: number;
}

const stepsOver = (events: number): fc.Arbitrary<readonly Step[]> =>
  fc.array(
    fc.record({
      event: fc.integer({ min: 0, max: events - 1 }),
      atOnce: fc.boolean(),
    }),
    { minLength: 1, maxLength: 5, size: 'max' },
  );

const timed = (steps: readonly Step[]): readonly Delivery[] =>
  steps.map((step, index) => ({
    ...step,
    at: START + index * REDELIVERED_AFTER_MS,
  }));

const firstOf = (deliveries: readonly Delivery[]): readonly Delivery[] =>
  deliveries
    .filter(
      (each, index) =>
        deliveries.findIndex((other) => other.event === each.event) === index,
    )
    .map((each) => ({ ...each, atOnce: false }));

const delivered = async (
  deliveries: readonly Delivery[],
  handle: (event: number, at: number) => Promise<void>,
): Promise<void> => {
  for (const each of deliveries) {
    const outcomes = await Promise.allSettled(
      each.atOnce
        ? [handle(each.event, each.at), handle(each.event, each.at)]
        : [handle(each.event, each.at)],
    );

    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') {
        await handle(each.event, each.at + 1_000);
      }
    }
  }
};

const clockAt = (at: number): ClockPort => ({
  now: () => new Date(at),
  sleep: async () => {},
});

const about = (event: DomainEvent, runId: string): boolean =>
  'runId' in event &&
  event.runId instanceof RunId &&
  event.runId.value === runId;

// What is there before the subscriber heard anything, and what it left behind where it heard each event once and
// where it heard them as delivered.
interface Heard {
  readonly unheard: unknown;
  readonly once: unknown;
  readonly asDelivered: unknown;
}

const heard = async <Subject,>(
  steps: readonly Step[],
  made: () => Promise<Subject>,
  handling: (subject: Subject) => (event: number, at: number) => Promise<void>,
  left: (subject: Subject) => Promise<unknown>,
): Promise<Heard> => {
  const deliveries = timed(steps);
  const leftAfter = async (each: readonly Delivery[]): Promise<unknown> => {
    const subject = await made();

    await delivered(each, handling(subject));

    return left(subject);
  };
  const [unheard, once, asDelivered] = await Promise.all([
    leftAfter([]),
    leftAfter(firstOf(deliveries)),
    leftAfter(deliveries),
  ]);

  return { unheard, once, asDelivered };
};

const AGAIN_AND_AT_ONCE = [
  { event: 0, atOnce: false },
  { event: 0, atOnce: true },
];

const judged = <History extends { readonly steps: readonly Step[] }>(
  laws: { readonly once: string; readonly again: string },
  cameTo: (history: History) => Promise<Heard>,
  // What it must have left behind once it heard each event, by the rules.
  owed: (history: History) => unknown,
) =>
  judgedBy<History, Heard & { readonly owed: unknown }>(
    async (history) => ({ ...(await cameTo(history)), owed: owed(history) }),
    [
      {
        law: laws.once,
        holds: (outcome) => isDeepStrictEqual(outcome.once, outcome.owed),
        broken: {
          history: { fixed: 'again and at once' },
          // A subscriber that does nothing leaves what was there.
          shows: (outcome) => ({ ...outcome, once: outcome.unheard }),
        },
      },
      {
        law: laws.again,
        holds: ({ once, asDelivered }) => isDeepStrictEqual(once, asDelivered),
        broken: {
          history: { fixed: 'again and at once' },
          shows: (outcome) => ({ ...outcome, asDelivered: outcome.unheard }),
        },
      },
    ],
  );

// When it first hears an event, or null when it never does.
const firstAt = (steps: readonly Step[], event: number): Date | null => {
  const found = timed(steps).find((each) => each.event === event);

  return found ? new Date(found.at) : null;
};

let database: TestDatabase;
let context: DrizzleContext;
const committed: DomainEvent[] = [];

const dispatcher: DomainEventDispatcher = {
  dispatch: async (events) =>
    context.afterCommit(() => committed.push(...events)),
};

const committedKinds = (runId: string): readonly string[] =>
  committed.filter((event) => about(event, runId)).map((event) => event.kind);

beforeAll(async () => {
  database = await openDatabase('event_subscriber_redelivery');
  context = new DrizzleContext(database.db);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const runsAt = (at: number) => {
  const runs = new DrizzleRunRepository(context, dispatcher);

  return {
    runs,
    service: new Runs(
      runs,
      partial<ContentHashPort>({}),
      clockAt(at),
      partial<HeldHarnessKeys>({ of: async () => [] }),
      partial<QueuedRunStores>({ enqueued: async () => {} }),
    ),
    completing: new CompleteRunHandler(
      runs,
      context,
      clockAt(at),
      partial<RunFileSources>({}),
      partial<HarnessFailuresPort>({ showsAUsageLimit: () => false }),
      partial<PrepareFailuresPort>({ showsAPassingFetchFailure: () => false }),
      partial<HarnessHolds>({
        struck: async () => {},
        ranPast: async () => {},
      }),
      partial<HeldHarnessKeys>({ of: async () => [] }),
      partial<EgressSecretFetches>({}),
    ),
  };
};

const claimedRun = async (): Promise<string> => {
  const id = randomUUID();

  await insertRuns(database.db, {
    id,
    workspaceId: `ws_${id}`,
    harness: 'dev',
    state: 'claimed',
    claimedBy: HOLDER,
    leaseExpiresAt: new Date(START + LEASE_MS),
    placement: [],
    ...requestedBySpec(id),
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });

  return id;
};

const completedRun = async (runId: string, failed: boolean): Promise<void> => {
  await runsAt(START).completing.execute(
    new CompleteRunCommand(
      runId,
      HOLDER,
      failed ? 1 : 0,
      failed ? 'failed' : 'ended',
      undefined,
      { next: 'review', note: 'Which queue?' },
      'session_1',
    ),
  );
};

const CANCELLED_BEFORE = 'cancelled before';

type RunBefore = 'queued' | 'claimed' | 'completed' | 'failed' | 'cancelled';

const runIn = async (before: RunBefore): Promise<string> => {
  const runId = await claimedRun();

  switch (before) {
    case 'queued':
      await database.db
        .update(schema.run)
        .set({ state: 'queued', claimedBy: null, leaseExpiresAt: null })
        .where(eq(schema.run.id, runId));
      return runId;
    case 'claimed':
      return runId;
    case 'completed':
    case 'failed':
      await completedRun(runId, before === 'failed');
      return runId;
    case 'cancelled':
      await database.db
        .update(schema.run)
        .set({ state: 'queued', claimedBy: null, leaseExpiresAt: null })
        .where(eq(schema.run.id, runId));
      await runsAt(START).service.cancel(RunId.of(runId), CANCELLED_BEFORE);
      return runId;
  }
};

const runState = async (runId: string): Promise<unknown> => {
  const [row] = await database.db
    .select({
      state: schema.run.state,
      endedAt: schema.run.endedAt,
      stopRequestedAt: schema.run.stopRequestedAt,
      claimedBy: schema.run.claimedBy,
      leaseExpiresAt: schema.run.leaseExpiresAt,
      exitCode: schema.run.exitCode,
      failure: schema.run.failure,
      detail: schema.run.detail,
      stopped: schema.run.stopped,
    })
    .from(schema.run)
    .where(eq(schema.run.id, runId));

  return { row, events: committedKinds(runId) };
};

type EndedAs = 'completed' | 'failed' | 'exhausted' | 'cancelled';

type DispatchBefore = 'ordered' | 'enqueued' | 'refused';

const dispatchIn = async (before: DispatchBefore): Promise<RunId> => {
  const runId = RunId.of(randomUUID());
  const ordered = Dispatch.ordered({
    id: runId,
    workspaceId: WorkspaceId.of(`ws_${runId.value}`),
    teamId: null,
    subject: {
      kind: 'task',
      taskId: TaskId.of(`task_${runId.value}`),
      revision: TaskRevision.of(0),
      stationId: StationId.of('station_1'),
      driver: 'line',
    },
    configuredAs: null,
    order: runOrderOf(runId),
    now: new Date(START),
  });
  const dispatches = new DrizzleDispatchRepository(context, dispatcher);

  await dispatches.add(ordered);

  const found = await dispatches.find(runId);

  if (!found || before === 'ordered') {
    return runId;
  }

  await dispatches.save(
    before === 'enqueued'
      ? found.enqueuedAsRun()
      : found.refusedFor(REFUSED_FOR),
  );

  return runId;
};

const endedEvent = (
  runId: RunId,
  as: EndedAs,
  at: number,
): RunEndedIntegrationEvent => {
  const part = {
    runId: runId.value,
    workspaceId: `ws_${runId.value}`,
    requester: requestedBy.task(`task_${runId.value}`, 0),
    endedAt: new Date(at).toISOString(),
  };

  switch (as) {
    case 'completed':
      return runEnded(part);
    case 'failed':
      return runFailed(part);
    case 'exhausted':
      return runExhausted({ ...part, failure: 'runner-lost' });
    case 'cancelled':
      return runCancelled({ ...part, started: false });
  }
};

const dispatchState = async (runId: RunId): Promise<unknown> => {
  const [row] = await database.db
    .select({
      enqueued: schema.dispatch.enqueued,
      refused: schema.dispatch.refused,
      detachedAt: schema.dispatch.detachedAt,
      endedAt: schema.dispatch.endedAt,
      outcome: schema.dispatch.outcome,
      failure: schema.dispatch.failure,
      stopped: schema.dispatch.stopped,
      superseded: schema.dispatch.superseded,
    })
    .from(schema.dispatch)
    .where(eq(schema.dispatch.id, runId.value));

  return { row, events: committedKinds(runId.value) };
};

const endingsOf = (runId: RunId, as: EndedAs) => {
  const ended = endedEvent(runId, as, START);

  return (event: number, at: number): Promise<void> => {
    const endings = new DispatchRunEndings(
      new DrizzleDispatchRepository(context, dispatcher),
      clockAt(at),
    );

    return event === 0
      ? endings.onRunEnded(ended)
      : endings.onTaskRunDetached(
          new TaskRunDetached(
            TaskId.of(`task_${runId.value}`),
            WorkspaceId.of(`ws_${runId.value}`),
            runId,
          ),
        );
  };
};

const cancellingOf =
  (runId: string) =>
  (_event: number, at: number): Promise<void> =>
    new CancelDetachedRun(runsAt(at).service).on(
      new TaskRunDetached(
        TaskId.of(`task_${runId}`),
        WorkspaceId.of(`ws_${runId}`),
        RunId.of(runId),
      ),
    );

const launch = partial<HarnessLaunchPort>({
  skillHomes: () => ['.claude/skills'],
});

const usageRecorded: DomainEvent[] = [];

const recordingOf = (event: RunEnded) => (): Promise<void> =>
  new RecordRunUsage(
    new DrizzleRunUsages(context, {
      dispatch: async (events) =>
        context.afterCommit(() => usageRecorded.push(...events)),
    }),
    launch,
    partial<LoggerPort>({ warn: () => undefined }),
  ).onRunEnded(event);

const endedRunWith = async (
  steps: readonly string[],
  failed: boolean,
): Promise<RunEnded> => {
  const runId = await claimedRun();

  await new DrizzleRunJournal(context, clockAt(START)).append(
    RunAttempt.of(RunId.of(runId), 1),
    steps.map((message, index) => ({
      seq: index + 1,
      type: 'step.ended',
      at: new Date(START + index * 1_000),
      message,
    })),
  );
  await completedRun(runId, failed);

  const ended = committed.find(
    (event): event is RunEnded =>
      event instanceof RunEnded && event.runId.value === runId,
  );

  if (!ended) {
    throw new Error(`Run ${runId} ended without a RunEnded event`);
  }

  return ended;
};

const usageState = async (runId: RunId): Promise<unknown> => {
  const rows = await database.db
    .select({
      attempt: schema.runUsage.attempt,
      ms: schema.runUsage.ms,
      steps: schema.runUsage.steps,
      errors: schema.runUsage.errors,
      changedLines: schema.runUsage.changedLines,
      inputTokens: schema.runUsage.inputTokens,
      outputTokens: schema.runUsage.outputTokens,
      tools: schema.runUsage.tools,
    })
    .from(schema.runUsage)
    .where(eq(schema.runUsage.runId, runId.value));

  return {
    rows,
    events: usageRecorded
      .filter((event) => about(event, runId.value))
      .map((event) => event.kind),
  };
};

interface EndingHistory {
  readonly before: DispatchBefore;
  readonly as: EndedAs;
  readonly steps: readonly Step[];
}

const REFUSED_FOR = 'order-refused';

const FAILURES: Record<EndedAs, string | null> = {
  completed: null,
  failed: 'exited',
  exhausted: 'runner-lost',
  cancelled: null,
};

const dispatchOwed = ({ before, as, steps }: EndingHistory): unknown => {
  const endedAt = firstAt(steps, 0);
  const detachedAt = firstAt(steps, 1);
  // Its task went on without a run that then failed, or had failed. A refused one never became a run.
  const superseded =
    before !== 'refused' &&
    endedAt !== null &&
    detachedAt !== null &&
    FAILURES[as] !== null;

  return {
    row: {
      enqueued: before === 'enqueued',
      refused: before === 'refused' ? REFUSED_FOR : null,
      detachedAt,
      endedAt: endedAt && new Date(START),
      outcome: endedAt && as,
      failure: endedAt && FAILURES[as],
      stopped: false,
      superseded,
    },
    events: [
      'dispatch.ordered',
      ...(before === 'refused' ? ['dispatch.refused'] : []),
      ...(endedAt ? ['dispatch.ended'] : []),
      ...(superseded ? ['dispatch.superseded'] : []),
    ],
  };
};

oracleProperty({
  id: 'event-subscriber-redelivery-endings',
  law: {
    statement:
      'However often a subscriber hears that a run ended or was detached, later or at once, its dispatch ends or detaches as if it heard each event once. Heard once, the run’s end is recorded with its outcome, and a detached run that failed is superseded, unless it was refused.',
    authority:
      "The redelivery test this replaces (#756): 'ends or detaches a dispatch as if it heard each event once'.",
    limits:
      'One dispatch, up to five deliveries of two events. A delivery that fails is tried once more.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/dispatch-run-endings.handler.ts#DispatchRunEndings.onRunEnded',
    'src/contexts/work/application/events/handlers/dispatch-run-endings.handler.ts#DispatchRunEndings.onTaskRunDetached',
  ],
  histories: {
    arbitrary: fc.record<EndingHistory>({
      before: fc.constantFrom<DispatchBefore>('ordered', 'enqueued', 'refused'),
      as: fc.constantFrom<EndedAs>(
        'completed',
        'failed',
        'exhausted',
        'cancelled',
      ),
      steps: stepsOver(2),
    }),
    runs: RUNS,
    fixedSeeds: [],
    fixed: [
      {
        name: 'again and at once',
        history: {
          before: 'enqueued',
          as: 'completed',
          steps: AGAIN_AND_AT_ONCE,
        },
      },
    ],
  },
  ...judged<EndingHistory>(
    {
      once: 'a dispatch that hears each event once ends and detaches as the rules say',
      again: 'a dispatch ends or detaches as if each event was heard once',
    },
    ({ before, as, steps }) =>
      heard(
        steps,
        () => dispatchIn(before),
        (runId) => endingsOf(runId, as),
        dispatchState,
      ),
    dispatchOwed,
  ),
});

interface CancellingHistory {
  readonly before: RunBefore;
  readonly steps: readonly Step[];
}

const NOT_LEASED = {
  stopRequestedAt: null,
  claimedBy: null,
  leaseExpiresAt: null,
};

const cancelledFor = (detail: string) => ({
  row: {
    ...NOT_LEASED,
    state: 'cancelled',
    endedAt: new Date(START),
    exitCode: -1,
    failure: 'cancelled',
    detail,
    stopped: false,
  },
  events: ['run.cancelled'],
});

const reportedAs = (state: 'completed' | 'failed') => ({
  row: {
    ...NOT_LEASED,
    state,
    endedAt: new Date(START),
    claimedBy: HOLDER,
    exitCode: state === 'failed' ? 1 : 0,
    failure: state === 'failed' ? 'exited' : null,
    detail: null,
    stopped: false,
  },
  events: ['run.ended'],
});

// The first delivery always comes at the start. A run that has ended stays as it ended.
const runOwed = ({ before }: CancellingHistory): unknown => {
  switch (before) {
    case 'queued':
      return cancelledFor('Task moved on before a runner claimed the run.');
    case 'claimed':
      return {
        row: {
          state: 'claimed',
          endedAt: null,
          stopRequestedAt: new Date(START),
          claimedBy: HOLDER,
          leaseExpiresAt: new Date(START + LEASE_MS),
          exitCode: null,
          failure: null,
          detail: null,
          stopped: false,
        },
        events: ['run.stop-requested'],
      };
    case 'completed':
    case 'failed':
      return reportedAs(before);
    case 'cancelled':
      return cancelledFor(CANCELLED_BEFORE);
  }
};

oracleProperty({
  id: 'event-subscriber-redelivery-cancelling',
  law: {
    statement:
      'However often a subscriber hears that a run was detached, later or at once, the run is cancelled as if it heard it once. Heard once, a queued run is cancelled, a runner that has it is asked to stop, and a run that ended stays as it is.',
    authority:
      "The redelivery test this replaces (#756): 'cancels a detached run as if it heard the detachment once'.",
    limits:
      'One run, up to five deliveries of one event. A delivery that fails is tried once more.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/cancel-detached-run.handler.ts#CancelDetachedRun.on',
  ],
  histories: {
    arbitrary: fc.record<CancellingHistory>({
      before: fc.constantFrom<RunBefore>(
        'queued',
        'claimed',
        'completed',
        'failed',
        'cancelled',
      ),
      steps: stepsOver(1),
    }),
    runs: RUNS,
    fixedSeeds: [],
    fixed: [
      {
        name: 'again and at once',
        history: { before: 'claimed', steps: AGAIN_AND_AT_ONCE },
      },
    ],
  },
  ...judged<CancellingHistory>(
    {
      once: 'a run whose detachment is heard once is cancelled, or stopped if a runner has it, unless it ended',
      again: 'a run is cancelled as if its detachment was heard once',
    },
    ({ before, steps }) =>
      heard(steps, () => runIn(before), cancellingOf, runState),
    runOwed,
  ),
});

interface UsageHistory {
  readonly ran: readonly string[];
  readonly failed: boolean;
  readonly steps: readonly Step[];
}

const usageOwed = ({ ran }: UsageHistory): unknown => ({
  rows: [
    {
      attempt: 1,
      ms: null,
      steps: ran.length,
      errors: 0,
      changedLines: 0,
      inputTokens: null,
      outputTokens: null,
      tools: { skills: [], servers: [] },
    },
  ],
  events: ['run.usage-recorded'],
});

oracleProperty({
  id: 'event-subscriber-redelivery-usage',
  law: {
    statement:
      'However often a subscriber hears that a run ended, later or at once, the usage of the run is recorded once, with the steps that its journal holds.',
    authority:
      "The redelivery test this replaces (#756): 'records the usage of an ended run once, however often it hears the run ended'.",
    limits:
      'One run of up to three steps, up to five deliveries of one event. A delivery that fails is tried once more.',
  },
  owns: [
    'src/contexts/runs/application/events/handlers/record-run-usage.handler.ts#RecordRunUsage.onRunEnded',
  ],
  histories: {
    arbitrary: fc.record<UsageHistory>({
      ran: fc.array(fc.constantFrom('build', 'test', 'lint'), {
        maxLength: 3,
      }),
      failed: fc.boolean(),
      steps: stepsOver(1),
    }),
    runs: RUNS,
    fixedSeeds: [],
    fixed: [
      {
        name: 'again and at once',
        history: {
          ran: ['build', 'test'],
          failed: false,
          steps: AGAIN_AND_AT_ONCE,
        },
      },
    ],
  },
  ...judged<UsageHistory>(
    {
      once: 'the usage of a run whose end is heard once is what its journal holds',
      again: 'the usage of a run is recorded once',
    },
    ({ ran, failed, steps }) =>
      heard(
        steps,
        () => endedRunWith(ran, failed),
        recordingOf,
        ({ runId }) => usageState(runId),
      ),
    usageOwed,
  ),
});
