import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import {
  Agent,
  type AgentDefinition,
} from '@agents/domain/aggregates/agent.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type {
  AgentSpendRepository,
  OpenCharge,
} from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { causeOf, JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const AT_ONCE: TransactionPort = { inTransaction: (work) => work() };

/** Juno as it is stored, on one team. */
export const juno = (
  over: Partial<AgentDefinition> & {
    readonly paused?: boolean;
    readonly version?: number;
  } = {},
): Agent =>
  Agent.rehydrate({
    ...JUNO,
    key: AgentKey.of('juno'),
    name: AgentName.of('Juno'),
    role: AgentRole.of(''),
    prompt: AgentPrompt.none,
    harness: null,
    model: null,
    effort: null,
    repositories: null,
    tools: [],
    tasks: TaskPolicy.withDefaults({}),
    monthlyCeiling: MonthlyCeiling.of(20),
    routines: [],
    paused: false,
    pausedAt: null,
    managedBy: 'terraform',
    createdAt: NOON,
    version: 1,
    ...over,
    look: AgentLook.unlike([]),
  });

/** One agent. Null: it is gone. */
export class OneAgent {
  constructor(public stored: Agent | null) {}

  readonly port = partial<AgentRepository>({
    withId: async () => this.stored,
    locked: async () => this.stored,
  });
}

export class WakeUpsInMemory {
  stored: readonly WakeUp[] = [];

  readonly kinds: string[] = [];

  readonly port = partial<WakeUpRepository>({
    withId: async (id) => this.one((each) => each.id.equals(id)),
    ofRun: async (id) => this.one((each) => each.runId?.equals(id) ?? false),
    lockOf: async () => {},
    someOf: async (_, max) => this.stored.slice(0, max),
    waitingOf: async () =>
      this.stored.filter((each) => each.state === 'waiting'),
    inFlightOf: async () => this.one(inFlight),
    inFlightSince: async (before, max, after) =>
      this.stored
        .filter((each) => inFlight(each) && each.movedAt < before)
        .filter((each) => !after || each.id.value > after.id.value)
        .slice(0, max),
    save: async (saved) => {
      this.kinds.push(...saved.pullEvents().map((each) => each.kind));
      this.stored = [
        ...this.stored.filter((each) => !each.id.equals(saved.id)),
        ...(saved.isDeleted ? [] : [againOf(saved)]),
      ].sort((a, b) => a.id.value.localeCompare(b.id.value));
    },
  });

  one(is: (each: WakeUp) => boolean): WakeUp | null {
    return this.stored.find(is) ?? null;
  }

  state(id: string): string | undefined {
    return this.one((each) => each.id.value === id)?.state;
  }

  async waiting(
    id: string,
    at: Date = NOON,
    cause: WakeUpCause = causeOf(id),
  ): Promise<WakeUp> {
    await this.port.save(
      WakeUp.request({
        id: WakeUpId.of(id),
        agent: JUNO,
        place: WakeUpPlace.main,
        cause,
        at,
      }),
    );

    const stored = this.one((each) => each.id.value === id);

    if (!stored) {
      throw new Error(`No wake-up ${id}`);
    }

    return stored;
  }
}

const inFlight = (each: WakeUp): boolean =>
  each.state === 'admitted' || each.state === 'started';

const againOf = (saved: WakeUp): WakeUp =>
  WakeUp.rehydrate({
    id: saved.id,
    agent: saved.agent,
    place: saved.place,
    causes: saved.causes,
    state: saved.state,
    runId: saved.runId,
    outcome: saved.outcome,
    requestedAt: saved.requestedAt,
    movedAt: saved.movedAt,
    closedAt: saved.closedAt,
    version: saved.version + 1,
  });

const isHeld = ({ stopped, resting }: AgentSpend): boolean =>
  stopped || resting;

export class SpendsInMemory {
  stored: readonly AgentSpend[] = [];

  readonly kinds: string[] = [];

  readonly port = partial<AgentSpendRepository>({
    of: async (_, month) =>
      this.stored.find((each) => each.month.equals(month)) ?? null,
    holding: async (key) => this.stored.find((each) => each.holds(key)) ?? null,
    stoppedAmong: async (ids, month) =>
      this.stored
        .filter((each) => each.stopped && each.month.equals(month))
        .flatMap((each) => ids.filter((id) => id.equals(each.agentId))),
    holdsOwnWork: async (_, month) =>
      this.stored.some((each) => isHeld(each) && each.month.equals(month)),
    restingIn: async (month, max, after) =>
      this.stored
        .filter((each) => each.resting && each.month.equals(month))
        .map((each) => each.agentId)
        .filter((each) => !after || each.value > after.value)
        .slice(0, max),
    heldBefore: async (month) =>
      this.stored.filter(
        (each) => isHeld(each) && each.month.value < month.value,
      ),
    reservedBefore: async (moment, max, after) =>
      this.stored
        .flatMap((each): readonly OpenCharge[] =>
          each.charges.filter(
            (charge) => charge.state === 'reserved' && charge.at < moment,
          ),
        )
        .filter((each) => !after || each.key > after.key)
        .slice(0, max),
    save: async (saved) => {
      this.kinds.push(...saved.pullEvents().map((each) => each.kind));
      this.stored = [
        ...this.stored.filter((each) => !each.month.equals(saved.month)),
        AgentSpend.rehydrate({
          agentId: saved.agentId,
          workspaceId: saved.workspaceId,
          teamId: saved.teamId,
          month: saved.month,
          charges: saved.charges,
          stopped: saved.stopped,
          resting: saved.resting,
          heldSince: saved.heldSince,
          announced: saved.announced,
          warned: saved.warned,
          version: saved.version + 1,
        }),
      ];
    },
  });

  get charges(): readonly (readonly [string, string, number])[] {
    return this.stored.flatMap((spend) =>
      spend.charges.map(
        (each) => [each.key, each.state, each.dollars] as const,
      ),
    );
  }
}

export class RoutinesInMemory {
  stored: readonly Routine[] = [];

  readonly kinds: string[] = [];

  readonly port = partial<RoutineRepository>({
    withId: async (id) =>
      this.stored.find((each) => each.id.equals(id)) ?? null,
    ofAgent: async () =>
      this.stored.filter((each) => each.state !== 'finished'),
    dueAt: async (moment) =>
      this.stored.filter((each) => each.nextDueAt && each.nextDueAt <= moment),
    save: async (saved) => {
      this.kinds.push(...saved.pullEvents().map((each) => each.kind));
      this.stored = [
        ...this.stored.filter((each) => !each.id.equals(saved.id)),
        ...(saved.isDeleted
          ? []
          : [
              Routine.rehydrate({
                id: saved.id,
                agent: saved.agent,
                by: saved.by,
                key: saved.key,
                declaredIn: saved.declaredIn,
                task: saved.task,
                schedule: saved.schedule,
                place: saved.place,
                state: saved.state,
                nextDueAt: saved.nextDueAt,
                turns: saved.turns,
                failures: saved.failures,
                idleTurns: saved.idleTurns,
                countedWakeUp: saved.countedWakeUp,
                createdAt: saved.createdAt,
                version: saved.version + 1,
              }),
            ]),
      ];
    },
  });

  get first(): Routine | undefined {
    return firstOf(this.stored);
  }
}

export const runFact = (
  runId: RunId,
  progress: {
    readonly started: boolean;
    readonly ended: boolean;
    readonly endedAt?: Date;
  },
): RunFacts => partial<RunFacts>({ runId, endedAt: null, ...progress });
