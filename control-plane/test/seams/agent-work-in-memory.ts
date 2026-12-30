// An agent, what wakes it and what it spends, in memory. The services and their subscribers are the real ones. What
// happens is delivered as the outbox does it: an event stays until its subscriber is done, and a server that dies loses
// what its transaction had not stored.
import type { AgentSpendingDto } from '@agents/application/dto/agent-activity.dto';
import type {
  RequestedWakeUp,
  WakeUpRequest,
} from '@agents/application/ports/wake-ups.port';
import { ReadAgentSpendingHandler } from '@agents/application/queries/handlers/read-agent-spending.handler';
import { ReadAgentSpendingQuery } from '@agents/application/queries/read-agent-spending.query';
import { AdmitWakeUps } from '@agents/application/services/admit-wake-ups.service';
import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import { AgentWakeUps } from '@agents/application/services/agent-wake-ups.service';
import { AgentsUpkeep } from '@agents/application/services/agents-upkeep.service';
import type { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import { ForgetAgents } from '@agents/application/services/forget-agents.service';
import { LateQuestions } from '@agents/application/services/late-questions.service';
import { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { RoutineTurns } from '@agents/application/services/routine-turns.service';
import { RunCharges } from '@agents/application/services/run-charges.service';
import { SeenAgents } from '@agents/application/services/seen-agents.service';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import {
  Agent,
  type AgentChanges,
} from '@agents/domain/aggregates/agent.aggregate';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { agentsWorkSubscribers } from '@agents/presentation/events/agents-work.subscribers';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import {
  type MeasuredUsagePublished,
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type {
  DomainEventSubscriber,
  OutboxRecord,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const JUNO = AgentId.of('agent_1');

export const MINUTE = 60_000;

export const HOUR = 60 * MINUTE;

const WORKSPACE = WorkspaceId.of('ws_1');

const TEAM = TeamId.of('team_1');

const ADMIN = { actsOnTeam: true, isAdmin: true, isMember: true };

const IN_FLIGHT = ['admitted', 'started'];

interface Delivery {
  readonly subscriber: DomainEventSubscriber;
  readonly event: DomainEvent;
}

export interface RunLife {
  readonly started: boolean;
  readonly ended: boolean;
  /** Set where the time of a run matters. */
  readonly startedAt?: Date;
  /** A runner lost it, so it waits for another one. */
  readonly waitsAgain?: boolean;
  readonly stopRequested?: boolean;
}

/** A part of what a run cost, as its usage says it. Null: no price is known. */
export interface Cost {
  readonly amount: number;
  readonly currency: string;
}

interface Stored {
  readonly agent: Agent | null;
  readonly wakeUps: readonly WakeUp[];
  readonly spends: readonly AgentSpend[];
  readonly told: readonly DomainEvent[];
  readonly due: readonly Delivery[];
}

const stateOf = (life: RunLife): RunFacts['state'] =>
  life.ended
    ? 'completed'
    : life.started && !life.waitsAgain
      ? 'claimed'
      : 'queued';

export class ServerDied extends Error {}

const byAge = (a: WakeUp, b: WakeUp): number =>
  a.requestedAt.getTime() - b.requestedAt.getTime() ||
  a.id.value.localeCompare(b.id.value);

const storedWakeUp = (saved: WakeUp, version: number): WakeUp =>
  WakeUp.rehydrate({
    id: saved.id,
    agent: saved.agent,
    place: saved.place,
    causes: saved.causes,
    state: saved.state,
    lane: saved.lane,
    runId: saved.runId,
    outcome: saved.outcome,
    requestedAt: saved.requestedAt,
    movedAt: saved.movedAt,
    closedAt: saved.closedAt,
    version,
  });

const storedSpend = (saved: AgentSpend, version: number): AgentSpend =>
  AgentSpend.rehydrate({
    agentId: saved.agentId,
    workspaceId: saved.workspaceId,
    teamId: saved.teamId,
    month: saved.month,
    charges: saved.charges.map((each) => ({ ...each })),
    stopped: saved.stopped,
    resting: saved.resting,
    announced: [...saved.announced],
    warned: [...saved.warned],
    version,
  });

const isHeld = ({ stopped, resting }: AgentSpend): boolean =>
  stopped || resting;

const again = {
  wakeUp: (one: WakeUp | undefined): WakeUp | null =>
    one ? storedWakeUp(one, one.version) : null,
  spend: (one: AgentSpend | undefined): AgentSpend | null =>
    one ? storedSpend(one, one.version) : null,
};

export class AgentWork {
  private stored: Stored = {
    agent: null,
    wakeUps: [],
    spends: [],
    told: [],
    due: [],
  };

  private inTransaction = false;

  private ids = 0;

  private readonly lives = new Map<
    string,
    RunLife & { readonly endedAt: Date | null }
  >();

  /** Called before each step that another server or a crash could come between: a call outside a transaction, or one that begins. */
  between: () => Promise<void> = async () => {};

  /** Called before each call of a repository. */
  calling: () => void = () => {};

  /** Called with each event, in the moment in which what it tells of is stored. */
  telling: (event: DomainEvent) => void = () => {};

  readonly clock: ClockPort = { now: () => this.now, sleep: async () => {} };

  private readonly transaction: TransactionPort = {
    inTransaction: (work) => this.transacted(work),
  };

  private readonly runFacts: RunFactsPort = {
    of: async (ids) => {
      await this.reached();

      return ids.flatMap((runId) => {
        const life = this.lives.get(runId.value);

        return life
          ? [
              partial<RunFacts>({
                runId,
                started: life.started,
                ended: life.ended,
                endedAt: life.endedAt,
                state: stateOf(life),
                stopRequested: life.stopRequested ?? false,
                spent: {
                  queuedMs: 0,
                  runningMs: 0,
                  firstStartedAt: life.startedAt ?? null,
                },
              }),
            ]
          : [];
      });
    },
  };

  private readonly agents = partial<AgentRepository>({
    withId: async (id) => {
      await this.reached();

      return this.agentWith(id);
    },
    locked: async (id) => {
      await this.reached();
      this.needsTransaction();

      return this.agentWith(id);
    },
  });

  private readonly wakeUpStore = partial<WakeUpRepository>({
    withId: async (id) => this.wakeUpWhere((each) => each.id.equals(id)),
    ofRun: async (runId) =>
      this.wakeUpWhere((each) => each.runId?.equals(runId) ?? false),
    lockOf: async () => {
      await this.reached();
      this.needsTransaction();
    },
    withCause: async (agentId, key) =>
      this.wakeUpWhere(
        (each) =>
          each.agent.id.equals(agentId) &&
          each.causes.some((cause) => cause.key === key),
      ),
    waitingIn: async (agentId, queue) =>
      this.wakeUpWhere(
        (each) =>
          each.agent.id.equals(agentId) &&
          each.state === 'waiting' &&
          each.queue === queue,
      ),
    waitingOf: async (agentId) =>
      this.wakeUpsWhere(
        (each) => each.agent.id.equals(agentId) && each.state === 'waiting',
      ),
    inFlightOf: async (agentId) =>
      this.wakeUpsWhere(
        (each) =>
          each.agent.id.equals(agentId) && IN_FLIGHT.includes(each.state),
      ),
    inFlightSince: async (before, max, after) =>
      (
        await this.wakeUpsWhere(
          (each) =>
            IN_FLIGHT.includes(each.state) &&
            each.movedAt < before &&
            (!after || byAge(after, each) < 0),
        )
      ).slice(0, max),
    someOf: async (agentId, max) =>
      (await this.wakeUpsWhere((each) => each.agent.id.equals(agentId))).slice(
        0,
        max,
      ),
    save: (saved) =>
      this.transacted(async () => {
        this.storeWakeUp(saved);
        this.tell(saved);
      }),
  });

  private readonly spendStore = partial<AgentSpendRepository>({
    of: async (agentId, month) =>
      this.spendWhere(
        (each) => each.agentId.equals(agentId) && each.month.equals(month),
      ),
    allOf: async (agentId) =>
      this.spendsWhere((each) => each.agentId.equals(agentId)),
    holding: async (key) => this.spendWhere((each) => each.holds(key)),
    stoppedAmong: async (agentIds, month) =>
      (
        await this.spendsWhere(
          (each) =>
            each.stopped &&
            each.month.equals(month) &&
            agentIds.some((id) => id.equals(each.agentId)),
        )
      ).map((each) => each.agentId),
    holdsOwnWork: async (agentId, month) =>
      (
        await this.spendsWhere(
          (each) =>
            isHeld(each) &&
            each.month.equals(month) &&
            each.agentId.equals(agentId),
        )
      ).length > 0,
    restingIn: async (month, max, after) =>
      this.spends
        .filter((each) => each.resting && each.month.equals(month))
        .map((each) => each.agentId)
        .filter((each) => !after || each.value > after.value)
        .slice(0, max),
    heldBefore: async (month, max) =>
      (
        await this.spendsWhere(
          (each) => isHeld(each) && each.month.value < month.value,
        )
      ).slice(0, max),
    reservedBefore: async (moment, max, after) =>
      (await this.spendsWhere(() => true))
        .flatMap((each) => each.charges)
        .filter(
          (each) =>
            each.state === 'reserved' &&
            each.at < moment &&
            (!after ||
              each.at > after.at ||
              (each.at.getTime() === after.at.getTime() &&
                each.key > after.key)),
        )
        .sort(
          (a, b) =>
            a.at.getTime() - b.at.getTime() || a.key.localeCompare(b.key),
        )
        .slice(0, max)
        .map(({ key, at }) => ({ key, at })),
    save: (saved) =>
      this.transacted(async () => {
        this.storeSpend(saved);
        this.tell(saved);
      }),
  });

  private readonly ceiling = new AgentCeiling(
    this.agents,
    this.spendStore,
    this.clock,
  );

  private readonly charges = new RunCharges(
    this.agents,
    this.spendStore,
    this.wakeUpStore,
    this.runFacts,
    this.transaction,
    this.clock,
  );

  private readonly port = new AgentWakeUps(
    new RequestWakeUps(
      this.agents,
      this.ceiling,
      this.wakeUpStore,
      {
        generate: () => {
          this.ids += 1;

          return `wake_${String(this.ids).padStart(3, '0')}`;
        },
      },
      this.transaction,
      this.clock,
    ),
    this.agents,
    this.wakeUpStore,
    this.charges,
    this.transaction,
    this.clock,
  );

  /** What is said to stop a run, and why. */
  readonly stopped: string[] = [];

  /** Whether Work says that a run neither answered these questions nor left anything behind. */
  isStuck: (
    runId: string,
    questions: readonly string[],
    agent: string,
  ) => boolean = () => false;

  /** Called before a run is stopped: what happens between the look and the stop. */
  stopping: () => void = () => {};

  private readonly runs = partial<RunsPort>({
    cancel: async (runId, reason) => {
      const life = this.lifeBeforeStop(runId);

      if (!life || life.ended) {
        return { was: life ? 'ended' : 'unknown', started: false };
      }

      // The runner that has it hears of it, and then ends it.
      if (stateOf(life) === 'claimed') {
        this.stopped.push(reason);
        this.runIs(runId.value, { ...life, stopRequested: true });

        return { was: 'claimed', started: life.started };
      }

      this.isStopped(runId, reason);

      return { was: 'queued', started: life.started };
    },
    cancelIfQueued: async (runId, reason) => {
      const life = this.lifeBeforeStop(runId);

      if (!life || life.ended) {
        return { outcome: life ? 'ended' : 'unknown' };
      }

      if (stateOf(life) === 'claimed') {
        return { outcome: 'claimed' };
      }

      this.isStopped(runId, reason);

      return { outcome: 'cancelled', started: life.started };
    },
  });

  private lifeBeforeStop(runId: RunId): RunLife | undefined {
    this.needsTransaction();
    this.stopping();

    return this.lives.get(runId.value);
  }

  private isStopped(runId: RunId, reason: string): void {
    this.stopped.push(reason);
    this.runIs(runId.value, { ...this.lifeOf(runId.value), ended: true });
  }

  lifeOf(runId: string): RunLife {
    return this.lives.get(runId) ?? { started: false, ended: false };
  }

  private readonly upkeep = new AgentsUpkeep(
    this.wakeUpStore,
    this.spendStore,
    this.ceiling,
    this.charges,
    this.runFacts,
    this.clock,
    new LateQuestions(
      this.wakeUpStore,
      this.runFacts,
      this.runs,
      {
        isStuck: async (agent, runId, questions) =>
          this.isStuck(runId.value, questions, agent.value),
      },
      this.transaction,
    ),
  );

  private readonly page = new ReadAgentSpendingHandler(
    new SeenAgents(
      {
        standingOn: async () => ({
          ...ADMIN,
          teamId: TEAM,
          workspaceId: WORKSPACE,
        }),
        standingsIn: async () => null,
      },
      this.agents,
    ),
    this.spendStore,
    this.clock,
  );

  // Routines have oracles of their own.
  private readonly subscribers = agentsWorkSubscribers(
    new AdmitWakeUps(
      this.agents,
      this.spendStore,
      this.wakeUpStore,
      this.transaction,
      this.clock,
    ),
    this.ceiling,
    this.charges,
    partial<DeclaredRoutines>({ follow: async () => {} }),
    partial<RoutineTurns>({
      wake: async () => {},
      count: async () => {},
      lapse: async () => {},
      loseConversation: async () => {},
      lose: async () => {},
    }),
    new ForgetAgents(
      partial<NotebookRepository>({ ofAgent: async () => null }),
      partial<RoutineRepository>({ allOf: async () => [] }),
      this.spendStore,
      this.wakeUpStore,
      this.clock,
    ),
  );

  constructor(
    public now: Date,
    ceiling: number,
  ) {
    const added = Agent.add({
      ...this.made,
      id: JUNO,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      name: AgentName.of('Juno'),
      role: AgentRole.of(''),
      look: null,
      harnesses: [],
      roster: AgentRoster.of([]),
      standing: ADMIN,
    }).change({ monthlyCeiling: MonthlyCeiling.of(ceiling) }, ADMIN, this.made);

    added.pullEvents();
    this.stored = { ...this.stored, agent: added };
  }

  /** What its page says about its month. */
  spending(): Promise<AgentSpendingDto | null> {
    return this.page.execute(new ReadAgentSpendingQuery(JUNO.value, 'ann'));
  }

  // ---- What happens to the agent ----

  wakes(request: WakeUpRequest): Promise<RequestedWakeUp> {
    return this.port.request(request);
  }

  starts(wakeUpId: string, runId: string): Promise<'started' | 'over'> {
    return this.port.start(wakeUpId, RunId.of(runId));
  }

  ends(runId: string): Promise<void> {
    return this.port.ended(RunId.of(runId), 'spoke');
  }

  closingOf(agentId: AgentId, key: string): Promise<Date | 'open' | null> {
    return this.port.closingOf(agentId, key);
  }

  drops(wakeUpId: string): Promise<void> {
    return this.port.cancel(wakeUpId);
  }

  isFor(wakeUpId: string, runId: RunId): ReturnType<AgentWakeUps['causesFor']> {
    return this.port.causesFor(wakeUpId, runId);
  }

  closes(question: string): Promise<void> {
    return this.port.questionClosed({ agentId: JUNO, key: question });
  }

  summarizes(runId: string): Promise<void> {
    return this.charges.charge({ agentId: JUNO, runId: RunId.of(runId) });
  }

  runIs(runId: string, life: RunLife): void {
    this.lives.set(runId, {
      ...life,
      endedAt: life.ended ? (this.lives.get(runId)?.endedAt ?? this.now) : null,
    });
  }

  /** The usage of a run is known. Null: it could not be read. */
  costs(
    runId: string,
    usage: {
      readonly harness: Cost | null;
      readonly metered: { readonly calls: number; readonly cost: Cost | null };
    } | null,
  ): void {
    const recorded: RunUsageRecordedIntegrationEvent = {
      kind: RUN_USAGE_RECORDED,
      runId,
      workspaceId: WORKSPACE.value,
      requester: {
        owner: 'work',
        kind: 'chat',
        id: 'chat_1',
        token: null,
        team: TEAM.value,
      },
      listed: true,
      attempt: 1,
      usage: usage
        ? partial<MeasuredUsagePublished>({
            known: true,
            harnessCost: usage.harness?.amount ?? null,
            harnessCurrency: usage.harness?.currency ?? null,
            metered: { ...usage.metered, inputTokens: 1, outputTokens: 1 },
          })
        : { known: false, reason: 'recording-failed' },
    };

    this.publish(recorded);
  }

  changes(changes: AgentChanges): void {
    this.keep((agent) => agent.change(changes, ADMIN, this.made));
  }

  capsAt(dollars: number): void {
    this.changes({ monthlyCeiling: MonthlyCeiling.of(dollars) });
  }

  pauses(): void {
    this.keep((agent) => agent.pause(ADMIN, this.made));
  }

  resumes(): void {
    this.keep((agent) => agent.resume(ADMIN, this.made));
  }

  isDeleted(): void {
    this.keep((agent) => agent.delete(ADMIN, this.made));
  }

  looksAfter(): Promise<void> {
    return this.upkeep.processDue();
  }

  // ---- What the outbox does ----

  /** Delivers what is due, each until its subscriber is done, and what follows from it. */
  async delivered(times = 1): Promise<void> {
    for (let left = 1_000; left > 0; left -= 1) {
      const next = firstOf(this.stored.due);

      if (!next) {
        return;
      }

      for (let done = 0; done < times; done += 1) {
        await this.untilDone(() =>
          next.subscriber.callsOut
            ? next.subscriber.handle(next.event, partial<OutboxRecord>({}))
            : this.transacted(() =>
                next.subscriber.handle(next.event, partial<OutboxRecord>({})),
              ),
        );
      }

      this.stored = {
        ...this.stored,
        due: this.stored.due.filter((each) => each !== next),
      };
    }

    throw new Error('It never comes to rest.');
  }

  /** Does it again after a server died in the middle, or when another one was first. */
  async untilDone<Result>(work: () => Promise<Result>): Promise<Result> {
    for (let left = 5; ; left -= 1) {
      try {
        return await work();
      } catch (error) {
        const passes =
          error instanceof ServerDied ||
          error instanceof WakeUpVersionConflictError ||
          error instanceof AgentSpendVersionConflictError;

        if (!passes || left === 0) {
          throw error;
        }
      }
    }
  }

  // ---- What became of it ----

  get told(): readonly DomainEvent[] {
    return this.stored.told;
  }

  get wakeUps(): readonly WakeUp[] {
    return this.stored.wakeUps;
  }

  get spends(): readonly AgentSpend[] {
    return this.stored.spends;
  }

  // ---- How it is stored ----

  private get made() {
    return { at: this.now, by: ChangeActor.spotlight(WORKSPACE) };
  }

  private keep(change: (agent: Agent) => Agent): void {
    const { agent } = this.stored;

    if (!agent) {
      return;
    }

    const changed = change(agent);

    if (changed !== agent) {
      this.stored = {
        ...this.stored,
        agent: changed.isDeleted ? null : changed,
      };
      this.tell(changed);
    }
  }

  private agentWith(id: AgentId): Agent | null {
    const { agent } = this.stored;

    return agent?.id.equals(id) ? agent : null;
  }

  private async wakeUpsWhere(
    is: (each: WakeUp) => boolean,
  ): Promise<readonly WakeUp[]> {
    await this.reached();

    return this.stored.wakeUps
      .filter(is)
      .sort(byAge)
      .flatMap((each) => again.wakeUp(each) ?? []);
  }

  private async wakeUpWhere(
    is: (each: WakeUp) => boolean,
  ): Promise<WakeUp | null> {
    return firstOf(await this.wakeUpsWhere(is)) ?? null;
  }

  private async spendsWhere(
    is: (each: AgentSpend) => boolean,
  ): Promise<readonly AgentSpend[]> {
    await this.reached();

    return this.stored.spends
      .filter(is)
      .flatMap((each) => again.spend(each) ?? []);
  }

  private async spendWhere(
    is: (each: AgentSpend) => boolean,
  ): Promise<AgentSpend | null> {
    return firstOf(await this.spendsWhere(is)) ?? null;
  }

  private storeWakeUp(saved: WakeUp): void {
    const { wakeUps } = this.stored;
    const before = wakeUps.find((each) => each.id.equals(saved.id));

    if ((before?.version ?? 0) !== saved.version) {
      throw new WakeUpVersionConflictError();
    }

    const others = wakeUps.filter((each) => each !== before);

    if (!saved.isDeleted) {
      this.assertUnique(saved, others);
    }

    this.stored = {
      ...this.stored,
      wakeUps: saved.isDeleted
        ? others
        : [...others, storedWakeUp(saved, saved.version + 1)],
    };
  }

  // As the unique indexes of the database do.
  private assertUnique(saved: WakeUp, others: readonly WakeUp[]): void {
    const theirs = others.filter((each) =>
      each.agent.id.equals(saved.agent.id),
    );

    if (
      (IN_FLIGHT.includes(saved.state) &&
        theirs.some(
          (each) => IN_FLIGHT.includes(each.state) && each.lane === saved.lane,
        )) ||
      (saved.state === 'waiting' &&
        theirs.some(
          (each) => each.state === 'waiting' && each.queue === saved.queue,
        )) ||
      theirs.some((each) =>
        each.causes.some((cause) =>
          saved.causes.some((mine) => mine.key === cause.key),
        ),
      ) ||
      others.some((each) => saved.runId && each.runId?.equals(saved.runId))
    ) {
      throw new Error('A unique index of wake-ups is violated.');
    }
  }

  private storeSpend(saved: AgentSpend): void {
    const { spends } = this.stored;
    const before = spends.find(
      (each) =>
        each.agentId.equals(saved.agentId) && each.month.equals(saved.month),
    );

    if ((before?.version ?? 0) !== saved.version) {
      throw new AgentSpendVersionConflictError();
    }

    const others = spends.filter((each) => each !== before);

    // As the primary key does, over all months.
    if (
      others.some(
        (each) =>
          each.agentId.equals(saved.agentId) &&
          saved.charges.some(({ key }) => each.holds(key)),
      )
    ) {
      throw new Error('The primary key of agent charges is violated.');
    }

    this.stored = {
      ...this.stored,
      spends: saved.isDeleted
        ? others
        : [...others, storedSpend(saved, saved.version + 1)],
    };
  }

  private tell(recorder: EventRecorder): void {
    for (const event of recorder.pullEvents()) {
      this.publish(event);
    }
  }

  private publish(event: DomainEvent): void {
    this.stored = {
      ...this.stored,
      told: [...this.stored.told, event],
      due: [
        ...this.stored.due,
        ...this.subscribers
          .filter((each) => each.kinds.includes(event.kind))
          .map((subscriber) => ({ subscriber, event })),
      ],
    };
    this.telling(event);
  }

  private async transacted<Result>(
    work: () => Promise<Result>,
  ): Promise<Result> {
    await this.reached();

    if (this.inTransaction) {
      return work();
    }

    const before = this.stored;
    const lives = [...this.lives];

    this.inTransaction = true;

    try {
      return await work();
    } catch (error) {
      this.stored = before;
      this.lives.clear();

      for (const [runId, life] of lives) {
        this.lives.set(runId, life);
      }

      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  private async reached(): Promise<void> {
    this.calling();

    if (!this.inTransaction) {
      await this.between();
    }
  }

  private needsTransaction(): void {
    if (!this.inTransaction) {
      throw new Error('A lock needs a transaction.');
    }
  }
}
