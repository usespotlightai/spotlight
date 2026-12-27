// An order that a task or a chat gives, and the run it becomes, through servers that stop half way and news that comes late.
//
//   the order is heard, the server stops once it made the run, the task lets go, all is heard again
//   // → one run, cancelled, and a record that says it was a run and that its task let go of it
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import { RUNS_EVENT_MAPPERS } from '@runs/application/integration-events/runs.event-mappers';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { Runs } from '@runs/application/services/runs.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer } from '@runs/domain/aggregates/run.fake-spec';
import { RunAlreadyExistsError } from '@runs/domain/exceptions/run-already-exists.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import {
  RUN_ENDED,
  type RunEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { CancelDetachedRun } from '@work/application/events/handlers/cancel-detached-run.handler';
import { DispatchRunEndings } from '@work/application/events/handlers/dispatch-run-endings.handler';
import { EnqueueOrderedRun } from '@work/application/events/handlers/enqueue-ordered-run.handler';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { DispatchVersionConflictError } from '@work/domain/exceptions/dispatch-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';

import { DispatchesInMemory } from './dispatches-in-memory';
import { noting, saying, seen } from './histories';

// ---- What happens ----

const STEPS = [
  'the order is heard',
  'the order is heard, but the server stops before it records what it did',
  // A server so slow that another takes its delivery over: it stands still before it makes the run, before it reads the record again, and before it writes to it.
  'a slow server hears the order',
  'the slow server goes on',
  'it is let go of',
  'the record hears it was let go of',
  'the run hears it was let go of',
  'a runner takes the run',
  'the run completes',
  'the run fails',
  // The task or chat takes up what came of the run, and goes on without it. That is no letting go.
  'it hears the run ended',
  'the record hears the run ended',
] as const;

type Step = (typeof STEPS)[number];

type By = 'a task' | 'a chat';

interface History {
  readonly by: By;
  readonly steps: readonly Step[];
}

// ---- What the rules say ----

type Ended = 'completed' | 'failed' | 'stopped' | 'cancelled';

interface Said {
  // What the record says of the order. Withdrawn, no run came of it.
  readonly record: 'ordered' | 'became a run' | 'withdrawn';
  // The step at which it heard so.
  readonly recordKnowsLetGo: number | null;
  readonly recordKnowsEnd: boolean;
}

interface Known extends Said {
  readonly held: boolean;
  readonly letGo: boolean;
  readonly run: 'none' | 'waits' | 'is worked' | 'is asked to stop' | Ended;
  readonly endedAt: number | null;
  // Where the slow server stands. Before it writes, it knows what, and whether the record changed since it read it.
  readonly slow:
    | null
    | 'before the run'
    | 'before it reads'
    | { readonly writes: Partial<Said>; readonly late: boolean };
}

const BEGUN: Known = {
  held: true,
  letGo: false,
  run: 'none',
  endedAt: null,
  record: 'ordered',
  recordKnowsLetGo: null,
  recordKnowsEnd: false,
  slow: null,
};

const endOf = ({ run }: Known): Ended | null =>
  run === 'completed' ||
  run === 'failed' ||
  run === 'stopped' ||
  run === 'cancelled'
    ? run
    : null;

const made = (known: Known): Known =>
  known.run === 'none' ? { ...known, run: 'waits' } : known;

// No runner starts it any more, and one that works on it is asked to stop.
const cancelled = (known: Known, at: number): Known =>
  known.run === 'waits'
    ? { ...known, run: 'cancelled', endedAt: at }
    : known.run === 'is worked'
      ? { ...known, run: 'is asked to stop' }
      : known;

const recorded = (known: Known, says: Partial<Said>): Known => ({
  ...known,
  ...says,
  slow:
    known.slow !== null && typeof known.slow === 'object'
      ? { ...known.slow, late: true }
      : known.slow,
});

// It is a run only if there was one to cancel.
const givingUp = (known: Known): Partial<Said> => ({
  record: known.run === 'none' ? 'withdrawn' : 'became a run',
});

const heardOrder = (known: Known, stops: boolean, at: number): Known => {
  if (known.record !== 'ordered') {
    return known;
  }

  // It ended, so it was a run.
  if (known.recordKnowsEnd) {
    return stops ? known : recorded(known, { record: 'became a run' });
  }

  const then = known.held ? made(known) : cancelled(known, at);

  return stops
    ? then
    : recorded(then, known.held ? { record: 'became a run' } : givingUp(known));
};

const slowGoesOn = (known: Known, at: number): Known => {
  const { slow } = known;

  if (slow === 'before the run') {
    return { ...made(known), slow: 'before it reads' };
  }

  if (slow === 'before it reads') {
    // The other server found no run to cancel, and this one made it since.
    if (known.record === 'withdrawn') {
      return { ...cancelled(known, at), slow: null };
    }

    if (known.record === 'became a run') {
      return { ...known, slow: null };
    }

    const then = known.held ? known : cancelled(known, at);

    return {
      ...then,
      slow: {
        writes: known.held ? { record: 'became a run' } : givingUp(known),
        late: false,
      },
    };
  }

  return slow === null || slow.late
    ? { ...known, slow: null }
    : { ...known, ...slow.writes, slow: null };
};

// What comes of a step, or null where it cannot happen.
const after = (known: Known, step: Step, at: number): Known | null => {
  const works = known.run === 'is worked' || known.run === 'is asked to stop';

  switch (step) {
    case 'the order is heard':
      return heardOrder(known, false, at);
    case 'the order is heard, but the server stops before it records what it did':
      return heardOrder(known, true, at);
    case 'a slow server hears the order':
      return known.slow === null &&
        known.held &&
        known.record === 'ordered' &&
        !known.recordKnowsEnd
        ? { ...known, slow: 'before the run' }
        : null;
    case 'the slow server goes on':
      return known.slow === null ? null : slowGoesOn(known, at);
    case 'it is let go of':
      return known.held ? { ...known, held: false, letGo: true } : null;
    case 'the record hears it was let go of':
      return !known.letGo
        ? null
        : known.recordKnowsLetGo === null
          ? recorded(known, { recordKnowsLetGo: at })
          : known;
    case 'the run hears it was let go of':
      return known.letGo ? cancelled(known, at) : null;
    case 'a runner takes the run':
      return known.run === 'waits' ? { ...known, run: 'is worked' } : null;
    case 'the run completes':
    case 'the run fails':
      return works
        ? {
            ...known,
            endedAt: at,
            run:
              known.run === 'is asked to stop'
                ? 'stopped'
                : step === 'the run fails'
                  ? 'failed'
                  : 'completed',
          }
        : null;
    case 'it hears the run ended':
      return known.held && endOf(known) !== null
        ? { ...known, held: false }
        : null;
    case 'the record hears the run ended':
      return endOf(known) === null
        ? null
        : known.recordKnowsEnd
          ? known
          : recorded(known, { recordKnowsEnd: true });
  }
};

// All the news still on its way arrives in the end, some of it twice.
const IN_THE_END: readonly Step[] = [
  'the slow server goes on',
  'the slow server goes on',
  'the slow server goes on',
  'the order is heard',
  'the record hears it was let go of',
  'the run hears it was let go of',
  'the record hears the run ended',
  'the order is heard',
];

// The run may have heard it was let go of before it was made. Nobody tells it again.
const allOf = (steps: readonly Step[]): readonly Step[] => [
  ...steps,
  ...IN_THE_END.filter(
    (step) =>
      step !== 'the run hears it was let go of' || !steps.includes(step),
  ),
];

interface Told {
  readonly runs: number;
  readonly run: Known['run'];
  // The run it goes on with once it let go of this one.
  readonly newerRun: { readonly run: string; readonly record: string };
  readonly record: Said['record'];
  readonly letGo: number | null;
  readonly ended: { readonly how: Ended; readonly at: number | null } | null;
  // What the rest of Spotlight is told of it, each once.
  readonly tells: readonly string[];
}

const judged = ({ by, steps }: History): Told => {
  const end = allOf(steps).reduce<Known>(
    (known, step, index) => after(known, step, index + 1) ?? known,
    BEGUN,
  );
  const ended = endOf(end);
  const asARun = end.record === 'became a run';

  return {
    runs: end.run === 'none' ? 0 : 1,
    run: end.run,
    newerRun: end.held
      ? { run: 'none', record: 'none' }
      : { run: 'waits', record: 'ordered' },
    record: end.record,
    letGo: end.recordKnowsLetGo,
    ended: ended && { how: ended, at: end.endedAt },
    tells: [
      'dispatch.ordered',
      asARun ? 'dispatch.briefed' : 'dispatch.refused',
      ...(ended ? ['dispatch.ended'] : []),
      ...(by === 'a task' &&
      asARun &&
      ended === 'failed' &&
      end.recordKnowsLetGo !== null
        ? ['dispatch.superseded']
        : []),
    ].sort(),
  };
};

// Every walk of up to that many steps that can happen, in which each step but the last changes something.
const walks = (most: number): readonly (readonly Step[])[] => {
  const from = (known: Known, left: number): (readonly Step[])[] =>
    left === 0
      ? [[]]
      : [
          [],
          ...STEPS.flatMap((step) => {
            const next = after(known, step, most - left + 1);

            if (!next) {
              return [];
            }

            return JSON.stringify(next) === JSON.stringify(known)
              ? [[step]]
              : from(next, left - 1).map((rest) => [step, ...rest]);
          }),
        ];

  return from(BEGUN, most);
};

// ---- What does happen ----

const NOW = new Date('2026-12-26T10:00:00.000Z');
const RUN = RunId.of('run_1');
// What the task or chat goes on with once it let go of the first.
const NEWER = RunId.of('run_2');
const RUNNER = RunnerId.of('runner_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const TASK = TaskId.of('task_1');
const CHAT = ChatId.of('chat_1');
// Each step has a time of its own.
const minute = (at: number): Date => new Date(NOW.getTime() + at * 60_000);
const minuteOf = (time: Date): number =>
  (time.getTime() - NOW.getTime()) / 60_000;

const ORDER: RunOrderContract = {
  runId: RUN.value,
  workspaceId: WORKSPACE.value,
  harness: 'claude-code',
  priority: 0,
  placement: {
    labelGroups: [],
    image: null,
    workingCopies: { kind: 'spotlight' },
    storeFollows: null,
  },
  spec: {
    command: { executable: 'claude-agent-acp', args: [] },
    briefing: 'Fix the queue.',
    handover: { options: ['Review'], noteLimit: 4_000 },
    resume: {},
  },
  requester: {
    owner: 'work',
    kind: 'task',
    id: 'task_1',
    token: '2',
    team: 'team_1',
  },
  policy: {
    holdsTurn: false,
    gated: false,
    actsBeyondItself: true,
    asks: 'requester',
    listed: true,
    exclusive: true,
    waitsOutHolds: true,
  },
  workingCopy: null,
  restore: null,
  extensions: {},
  tags: {},
  line: null,
  refusal: null,
};

const SUBJECTS = {
  'a task': {
    kind: 'task',
    taskId: TASK,
    revision: TaskRevision.of(2),
    stationId: StationId.of('station_1'),
    driver: 'line',
  },
  'a chat': { kind: 'chat', chatId: CHAT },
} as const;

// A server that stops: what it would write next is not written.
class Stopped extends Error {}

// Work that stands still at each gate until it is let on.
class Slowly {
  #goOn: (() => void) | null = null;
  #stands: () => void = () => {};

  gate(): Promise<void> {
    return new Promise((resolve) => {
      this.#goOn = resolve;
      this.#stands();
    });
  }

  begin(work: () => Promise<void>): Promise<void> {
    return this.untilItStands(() => {
      void work().finally(() => {
        this.#stands();
      });
    });
  }

  async goOn(): Promise<void> {
    const goOn = this.#goOn;

    if (goOn) {
      this.#goOn = null;
      await this.untilItStands(goOn);
    }
  }

  private untilItStands(then: () => void): Promise<void> {
    return new Promise((resolve) => {
      this.#stands = resolve;
      then();
    });
  }
}

class Spotlight {
  #minute = 0;
  readonly #clock: ClockPort = {
    now: () => minute(this.#minute),
    sleep: async () => {},
  };
  readonly dispatches = new DispatchesInMemory();
  readonly made: RunId[] = [];
  readonly #stored = new Map<string, Run>();
  #holds = RUN;
  #letGo = false;
  #ended: RunEndedIntegrationEvent | null = null;
  #slowly: Slowly | null = null;

  readonly #runs: RunsPort = new Runs(
    partial<RunRepository>({
      findById: async (id) => this.#stored.get(id.value) ?? null,
      add: async (run) => {
        if (this.#stored.has(run.id.value)) {
          throw new RunAlreadyExistsError(run.id.value);
        }
        this.made.push(run.id);
        this.keep(run);
      },
      save: async (run) => this.keep(run),
    }),
    { sha256: (text) => text },
    this.#clock,
    new HeldHarnessKeys(partial<HarnessLaunchPort>({ catalogue: () => [] }), {
      namesIn: async () => [],
      sandboxSecrets: async () => [],
    }),
    partial<QueuedRunStores>({ enqueued: async () => {} }),
  );

  constructor(private readonly by: By) {}

  runOf(id: RunId): Run | null {
    return this.#stored.get(id.value) ?? null;
  }

  private keep(run: Run): void {
    for (const event of run.pullEvents()) {
      const told = RUNS_EVENT_MAPPERS.find(
        ({ from }) => from === event.kind,
      )?.map(event, this.#clock.now());

      if (told?.kind === RUN_ENDED) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its kind says so
        this.#ended = told as RunEndedIntegrationEvent;
      }
    }
    this.#stored.set(run.id.value, run);
  }

  async order(id = RUN): Promise<void> {
    await this.dispatches.repository.add(
      Dispatch.ordered({
        id,
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        subject: SUBJECTS[this.by],
        configuredAs: null,
        briefedMemories: BriefedMemories.of({
          briefed: [{ id: 'memory_1', key: 'queues' }],
          omitted: [],
        }),
        order: RunOrdersMapper.toDispatchOrder({ ...ORDER, runId: id.value }),
        now: this.#clock.now(),
      }),
    );
  }

  private async hears(
    dispatches: DispatchRepository = this.dispatches.repository,
    runs: RunsPort = this.#runs,
  ): Promise<void> {
    try {
      await new EnqueueOrderedRun(
        dispatches,
        partial<TaskRepository>({
          find: async (id) =>
            id.equals(TASK)
              ? partial<Task>({
                  hasCurrentRun: (run) => run.equals(this.#holds),
                })
              : null,
        }),
        partial<ChatRepository>({
          find: async (id) =>
            id.equals(CHAT) && !this.#letGo
              ? partial<Chat>({
                  hasCurrentRun: (run) => run.equals(this.#holds),
                })
              : null,
        }),
        runs,
        { starting: async () => true },
      ).on(new DispatchOrdered(RUN, WORKSPACE));
    } catch (error) {
      // It is heard again later, as is everything whose record another changed first.
      if (
        !(error instanceof Stopped) &&
        !(error instanceof DispatchVersionConflictError)
      ) {
        throw error;
      }
    }
  }

  private savingBy(save: DispatchRepository['save']): DispatchRepository {
    const { repository } = this.dispatches;

    return {
      add: (added) => repository.add(added),
      find: (id) => repository.find(id),
      save,
    };
  }

  private async hearsSlowly(): Promise<void> {
    const slowly = new Slowly();
    const runs = this.#runs;

    this.#slowly = slowly;
    await slowly.begin(() =>
      this.hears(
        this.savingBy(async (saved) => {
          await slowly.gate();
          await this.dispatches.repository.save(saved);
        }),
        partial<RunsPort>({
          enqueue: async (order) => {
            await slowly.gate();
            const enqueued = await runs.enqueue(order);
            await slowly.gate();

            return enqueued;
          },
          cancel: (id, reason) => runs.cancel(id, reason),
        }),
      ),
    );
  }

  private ends(failed: boolean): void {
    const run = this.runOf(RUN);

    if (run?.state === 'claimed') {
      this.keep(
        run.complete(
          RUNNER,
          run.stopRequestedAt
            ? RunOutcome.stopped(ExitCode.of(1))
            : RunOutcome.of({ exitCode: ExitCode.of(failed ? 1 : 0), failed }),
          HandoverReport.of({ handover: null, session: null, heads: [] }),
          this.#clock.now(),
        ),
      );
    }
  }

  // With a run of its own, or, where the chat was deleted, another chat's.
  private async goesOn(): Promise<void> {
    this.#holds = NEWER;
    await this.order(NEWER);
    await this.#runs.enqueue({ ...ORDER, runId: NEWER.value });
  }

  async step(step: Step): Promise<void> {
    this.#minute += 1;

    const endings = new DispatchRunEndings(
      this.dispatches.repository,
      this.#clock,
    );
    const cancelling = new CancelDetachedRun(this.#runs);
    const detached = new TaskRunDetached(TASK, WORKSPACE, RUN);
    const deleted = partial<ChatDeleted>({ chatId: CHAT, runId: RUN });

    switch (step) {
      case 'the order is heard':
        return this.hears();
      case 'the order is heard, but the server stops before it records what it did':
        return this.hears(
          this.savingBy(async () => {
            throw new Stopped();
          }),
        );
      case 'a slow server hears the order':
        return this.hearsSlowly();
      case 'the slow server goes on':
        return this.#slowly?.goOn();
      case 'it is let go of':
        if (this.#holds.equals(RUN)) {
          this.#letGo = true;
          await this.goesOn();
        }
        return;
      case 'it hears the run ended':
        if (this.#ended && this.#holds.equals(RUN)) {
          await this.goesOn();
        }
        return;
      case 'the record hears it was let go of':
        if (this.#letGo) {
          await (this.by === 'a task'
            ? endings.onTaskRunDetached(detached)
            : endings.onChatDeleted(deleted));
        }
        return;
      case 'the run hears it was let go of':
        if (this.#letGo) {
          await (this.by === 'a task'
            ? cancelling.on(detached)
            : cancelling.onChatDeleted(deleted));
        }
        return;
      case 'a runner takes the run': {
        const run = this.runOf(RUN);

        if (run?.state === 'queued') {
          this.keep(run.claim(claimer(RUNNER), this.#clock.now()));
        }
        return;
      }
      case 'the run completes':
      case 'the run fails':
        this.ends(step === 'the run fails');
        return;
      case 'the record hears the run ended':
        if (this.#ended) {
          await endings.onRunEnded(this.#ended);
        }
    }
  }
}

const isOf = (event: object, id: RunId): boolean =>
  'runId' in event && event.runId instanceof RunId && event.runId.equals(id);

const runSeen = (run: Run | null): Known['run'] => {
  if (!run) {
    return 'none';
  }

  switch (run.state) {
    case 'queued':
      return 'waits';
    case 'claimed':
      return run.stopRequestedAt ? 'is asked to stop' : 'is worked';
    case 'completed':
      return run.outcome?.stopped ? 'stopped' : 'completed';
    case 'failed':
    case 'cancelled':
      return run.state;
    case 'suspended':
      throw new Error('it pauses at no turn');
  }
};

const RECORDS = {
  ordered: 'ordered',
  enqueued: 'became a run',
  refused: 'withdrawn',
} as const;

oracleProperty({
  id: 'work-dispatched-runs',
  law: {
    statement:
      'An order becomes one run at most, whatever servers stop, are slow or hear it again. It becomes one while its task or chat holds it. Once that let go, no runner starts the run, and one that works on it is asked to stop, also where a slow server made the run after another gave the order up. The newer run that the task or chat goes on with is left alone. Its record says it was withdrawn only where no run came of it by then; else it says that it became a run, how it ended, and that it was let go of where it was, but not where its task or chat only took up what came of it. The rest of Spotlight hears each of these once.',
    authority:
      "enqueue-ordered-run.handler.spec.ts: 'does nothing again once enqueued or refused', 'withdraws an order its task let go of before the run exists, cancelling any run an earlier try made', 'cancels the run when the task went on without it while it was enqueued, and leaves it to the task’s own event to say it let go', 'only marks enqueued a run that already ended, as a refused order does at once' and 'retries with the same order after a failure to enqueue'. dispatch.aggregate.spec.ts: 'is refused only before its run exists, and never enqueued once refused', 'ends once, whether or not its enqueueing was marked first', 'is superseded when its task let go of it and it then failed' and 'is superseded the same when it failed before its task let go of it'. event-delivery.ts: 'Another instance took over this domain event delivery after its lease ended'.",
    limits:
      'One order that the runs accept, of a task or a chat, with one slow server and a few steps, then all news once more. The runs are kept in memory, without the check of their version that their table makes. The run does not pause; runs-lives has the rest of its life. Where a slow server makes the run after another withdrew the order, the record stays withdrawn, as a refusal is final. A slow server that dies before it cancels such a run leaves it in the queue; that is not here. A delivery that failed so often that it is given up is not here.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/enqueue-ordered-run.handler.ts#EnqueueOrderedRun.on',
    'src/contexts/work/application/events/handlers/dispatch-run-endings.handler.ts#DispatchRunEndings.onRunEnded',
    'src/contexts/work/application/events/handlers/dispatch-run-endings.handler.ts#DispatchRunEndings.onTaskRunDetached',
    'src/contexts/work/application/events/handlers/dispatch-run-endings.handler.ts#DispatchRunEndings.onChatDeleted',
    'src/contexts/work/application/events/handlers/cancel-detached-run.handler.ts#CancelDetachedRun.on',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.enqueuedAsRun',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.refusedFor',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.noLongerHeld',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.detached',
    'src/contexts/work/domain/aggregates/dispatch.aggregate.ts#Dispatch.ended',
  ],
  histories: [
    ...walks(7).map((steps): History => ({ by: 'a task', steps })),
    ...walks(5).map((steps): History => ({ by: 'a chat', steps })),
  ],
  label: ({ by, steps }) => [`the order of ${by}`, ...steps].join('; '),
  resolve: (history) => history,
  model: judged,
  driver: noting(async ({ by, steps }, observe) => {
    const spotlight = new Spotlight(by);

    await spotlight.order();

    for (const step of allOf(steps)) {
      await spotlight.step(step);
    }

    const { repository, events } = spotlight.dispatches;
    const record = await repository.find(RUN);

    if (!record) {
      throw new Error('its record is gone');
    }

    const { ending } = record;

    observe('runs', spotlight.made.filter((id) => id.equals(RUN)).length);
    observe('run', runSeen(spotlight.runOf(RUN)));
    const newer = await repository.find(NEWER);

    observe('newer run', {
      run: runSeen(spotlight.runOf(NEWER)),
      record: newer?.status ?? 'none',
    });
    observe('record', RECORDS[record.status]);
    observe('let go', record.detachedAt && minuteOf(record.detachedAt));
    observe(
      'ended',
      ending && {
        how: ending.stopped ? 'stopped' : ending.outcome,
        at: minuteOf(ending.endedAt),
      },
    );
    observe(
      'tells',
      events
        .filter((event) => isOf(event, RUN))
        .map(({ kind }) => kind)
        .sort(),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'runs',
      'one run at most',
      seen(observations, 'runs'),
      expected.runs,
    ) ??
    differs(
      'run',
      'it is worked only while it is held',
      seen(observations, 'run'),
      expected.run,
    ) ??
    differs(
      'newer run',
      'a newer run is left alone',
      seen(observations, 'newer run'),
      expected.newerRun,
    ) ??
    differs(
      'record',
      'withdrawn only where no run came of it',
      seen(observations, 'record'),
      expected.record,
    ) ??
    differs(
      'let go',
      'the record knows it was let go of',
      seen(observations, 'let go'),
      expected.letGo,
    ) ??
    differs(
      'ended',
      'the record knows how it ended',
      seen(observations, 'ended'),
      expected.ended,
    ) ??
    differs(
      'tells',
      'each is told once',
      seen(observations, 'tells'),
      expected.tells,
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
      name: 'two runs are made',
      law: 'one run at most',
      history: { enumerated: 0 },
      corrupt: saying('runs', 2),
    },
    {
      name: 'its record says it was withdrawn',
      law: 'withdrawn only where no run came of it',
      history: { enumerated: 0 },
      corrupt: saying('record', 'withdrawn'),
    },
  ],
});
