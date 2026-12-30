// What the oracles of routines share: Juno, and stores that answer by what they are asked, give copies and refuse a
// save that somebody else overtook.
import { AdoptAgentCommand } from '@agents/application/commands/adopt-agent.command';
import { AdoptAgentHandler } from '@agents/application/commands/handlers/adopt-agent.handler';
import type { StandingOnTeam } from '@agents/application/ports/people.port';
import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import { AgentRoutines } from '@agents/application/services/agent-routines.service';
import {
  AT_ONCE,
  juno,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import { RoutineTurns } from '@agents/application/services/routine-turns.service';
import type {
  Agent,
  AgentDefinition,
} from '@agents/domain/aggregates/agent.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { RoutineCancelled } from '@agents/domain/events/routine-cancelled.event';
import { RoutineChanged } from '@agents/domain/events/routine-changed.event';
import { RoutineIdle } from '@agents/domain/events/routine-idle.event';
import { RoutinePaused } from '@agents/domain/events/routine-paused.event';
import { AgentVersionConflictError } from '@agents/domain/exceptions/agent-version-conflict.error';
import { RoutineVersionConflictError } from '@agents/domain/exceptions/routine-version-conflict.error';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import type { RoutineWakeUp } from '@agents/domain/value-objects/ended-turn.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import type {
  TeamPermissions,
  WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const MINUTE = 60_000;

export const ANN_ID = UserId.of('ann');

const ANN: StandingOnTeam = {
  teamId: JUNO.teamId,
  workspaceId: JUNO.workspaceId,
  actsOnTeam: true,
  isMember: true,
  isAdmin: false,
};

// Answers that the calendar gave before. Many histories ask the same, and agent-routine-times asks the real one.
const answers = new Map<string, Date>();

const real = new CronRoutineCalendar();

const CALENDAR: RoutineCalendar = {
  nextAfter: (cron, timezone, from) => {
    const question = `${cron} in ${timezone} after ${from.getTime()}`;
    const answer =
      answers.get(question) ?? real.nextAfter(cron, timezone, from);

    answers.set(question, answer);

    return new Date(answer);
  },
};

const routineAgain = (from: Routine, version = from.version): Routine =>
  Routine.rehydrate({
    id: from.id,
    agent: from.agent,
    by: from.by,
    key: from.key,
    declaredIn: from.declaredIn,
    task: from.task,
    schedule: from.schedule,
    place: from.place,
    state: from.state,
    nextDueAt: from.nextDueAt,
    turns: from.turns,
    failures: from.failures,
    idleTurns: from.idleTurns,
    countedWakeUp: from.countedWakeUp,
    createdAt: from.createdAt,
    version,
  });

const wakeUpAgain = (from: WakeUp, version = from.version): WakeUp =>
  WakeUp.rehydrate({
    id: from.id,
    agent: from.agent,
    place: from.place,
    causes: from.causes,
    state: from.state,
    lane: 0,
    runId: from.runId,
    outcome: from.outcome,
    requestedAt: from.requestedAt,
    movedAt: from.movedAt,
    closedAt: from.closedAt,
    version,
  });

class Routines {
  readonly rows = new Map<string, Routine>();

  readonly told: DomainEvent[] = [];

  // What the database answers when one of these is saved.
  readonly failing = new Map<string, Error>();

  readonly port = partial<RoutineRepository>({
    withId: async (id) => this.where((each) => each.id.equals(id))[0] ?? null,
    ofAgent: async (agentId) =>
      this.where(
        (each) => each.agent.id.equals(agentId) && each.state !== 'finished',
      ),
    allOf: async (agentId) =>
      this.where((each) => each.agent.id.equals(agentId)),
    dueAt: async (moment, max) =>
      this.where((each) => each.nextDueAt !== null && each.nextDueAt <= moment)
        .sort(
          (a, b) =>
            (a.nextDueAt?.getTime() ?? 0) - (b.nextDueAt?.getTime() ?? 0),
        )
        .slice(0, max),
    save: async (saved) => {
      const id = saved.id.value;

      if ((this.rows.get(id)?.version ?? 0) !== saved.version) {
        throw new RoutineVersionConflictError(saved.task.title);
      }

      const failure = this.failing.get(id);

      if (failure) {
        throw failure;
      }

      // As routine_agent_key_idx has it: one of each key for an agent.
      if (
        saved.key !== null &&
        this.where(
          (each) =>
            each.key === saved.key &&
            each.agent.id.equals(saved.agent.id) &&
            !each.id.equals(saved.id),
        ).length > 0
      ) {
        throw new RoutineVersionConflictError(saved.task.title);
      }

      if (saved.isDeleted) {
        this.rows.delete(id);
      } else {
        this.rows.set(id, routineAgain(saved, saved.version + 1));
      }

      this.told.push(...saved.pullEvents());
    },
  });

  private where(is: (each: Routine) => boolean): Routine[] {
    return [...this.rows.values()].filter(is).map((each) => routineAgain(each));
  }
}

class WakeUps {
  readonly rows = new Map<string, WakeUp>();

  readonly port = partial<WakeUpRepository>({
    lockOf: async () => {},
    withCause: async (agentId, key) =>
      this.where(
        (each) =>
          each.agent.id.equals(agentId) &&
          each.causes.some((cause) => cause.key === key),
      ),
    waitingIn: async (agentId, queue) =>
      this.where(
        (each) =>
          each.agent.id.equals(agentId) &&
          each.state === 'waiting' &&
          each.queue === queue,
      ),
    save: async (saved) => {
      const id = saved.id.value;

      if ((this.rows.get(id)?.version ?? 0) !== saved.version) {
        throw new WakeUpVersionConflictError();
      }

      // As wake_up_waiting_idx and wake_up_cause_occurrence_idx have it.
      const twice = this.where(
        (each) =>
          !each.id.equals(saved.id) &&
          each.agent.id.equals(saved.agent.id) &&
          ((each.state === 'waiting' &&
            saved.state === 'waiting' &&
            each.place.key === saved.place.key) ||
            each.causes.some(({ key }) =>
              saved.causes.some((cause) => cause.key === key),
            )),
      );

      if (twice) {
        throw new Error('duplicate key value violates unique constraint');
      }

      saved.pullEvents();
      this.rows.set(id, wakeUpAgain(saved, saved.version + 1));
    },
  });

  private where(is: (each: WakeUp) => boolean): WakeUp | null {
    const found = [...this.rows.values()].find(is);

    return found ? wakeUpAgain(found) : null;
  }
}

/** Juno as Terraform declares it, with so many routines. */
export const declaring = (many: number): AgentDefinition => ({
  key: AgentKey.of('juno'),
  name: AgentName.of('Juno'),
  role: AgentRole.of(''),
  look: null,
  prompt: AgentPrompt.none,
  harness: null,
  model: null,
  effort: null,
  repositories: null,
  tools: [],
  tasks: TaskPolicy.withDefaults({}),
  monthlyCeiling: MonthlyCeiling.of(20),
  routines: Array.from({ length: many }, (_, at) =>
    RoutineDefinition.of({
      key: `red-${at}`,
      trigger: RoutineTrigger.event({ event: 'github.checks.failed' }),
      instruction: 'Look.',
    }),
  ),
});

type Ended = 'quiet' | 'spoke' | 'failed' | 'lapsed' | 'cancelled';

/** The part of Spotlight that knows the routines of Juno. */
export class RoutinesOfJuno {
  readonly routines = new Routines();

  readonly wakeUps = new WakeUps();

  // The wake-ups of routines that are over, oldest first.
  private readonly over: (RoutineWakeUp & { readonly routineId: string })[] =
    [];

  agent: Agent | null = juno();

  // The agent as a server read it that has not looked since. Undefined when each reads it as it is.
  readBefore: Agent | null | undefined = undefined;

  atCeiling: 'no' | 'nearly' | 'yes' = 'no';

  // What Ann, the only person here, may still do on the team.
  ann: 'acts' | 'looks on' | 'is gone' = 'acts';

  now: Date;

  readonly app: AgentRoutines;

  readonly declared: DeclaredRoutines;

  private made = 0;

  constructor(begins: string) {
    this.now = new Date(begins);
    this.app = new AgentRoutines(
      this.agents,
      this.routines.port,
      CALENDAR,
      this.ids,
      AT_ONCE,
      this.clock,
    );
    this.declared = new DeclaredRoutines(
      this.agents,
      this.routines.port,
      CALENDAR,
      this.ids,
      AT_ONCE,
      this.clock,
    );
  }

  private readonly clock = { now: () => this.now, sleep: async () => {} };

  private readonly ids = { generate: () => `made_${(this.made += 1)}` };

  /** An apply of Terraform that declares so many routines for Juno. Its news come only when somebody follows them. */
  async applies(many: number): Promise<'done' | 'refused'> {
    if (!this.agent) {
      throw new Error('Juno is gone');
    }

    const applied = await new AdoptAgentHandler(
      partial<WorkspaceAccessPort>({
        permissionsInWorkspaceOfTeam: async () =>
          partial<TeamPermissions>({ configures: true }),
      }),
      {
        compile: () => ({ ok: true, definition: declaring(many) }),
      },
      this.agents,
      this.routines.port,
      { lock: async () => {} },
      AT_ONCE,
      this.clock,
    ).execute(
      new AdoptAgentCommand(
        JUNO.id.value,
        Actor.of(PersonPrincipal.of(ANN_ID), Client.named(undefined)),
        this.agent.version,
        {},
      ),
    );

    if (applied?.outcome === 'updated') {
      return 'done';
    }

    if (applied?.outcome === 'invalid') {
      return 'refused';
    }

    throw new Error(`The apply was answered with ${applied?.outcome}`);
  }

  private readonly agents = partial<AgentRepository>({
    save: async (saved) => {
      if (saved.version !== this.agent?.version) {
        throw new AgentVersionConflictError(saved.name.value);
      }

      this.agent = juno({
        version: saved.version + 1,
        routines: saved.routines,
      });
    },
    withId: async (id) =>
      this.known(
        id,
        this.readBefore === undefined ? this.agent : this.readBefore,
      ),
    locked: async (id) => this.known(id, this.agent),
  });

  private readonly spends = partial<AgentSpendRepository>({
    holdsOwnWork: async (id, month) =>
      this.atCeiling !== 'no' &&
      id.equals(JUNO.id) &&
      month.value === this.now.toISOString().slice(0, 7),
    stoppedAmong: async (ids, month) =>
      this.atCeiling === 'yes' &&
      month.value === this.now.toISOString().slice(0, 7)
        ? ids.filter((id) => id.equals(JUNO.id))
        : [],
  });

  /** One of the servers. Each looks for turns that are due by itself. */
  server(): RoutineTurns {
    const ceiling = new AgentCeiling(this.agents, this.spends, this.clock);

    return new RoutineTurns(
      this.agents,
      {
        standingOn: async (teamId, principal) =>
          this.ann !== 'is gone' &&
          teamId.equals(JUNO.teamId) &&
          principal.kind === 'person' &&
          principal.userId.equals(ANN_ID)
            ? { ...ANN, actsOnTeam: this.ann === 'acts' }
            : null,
        standingsIn: async () => null,
      },
      ceiling,
      this.routines.port,
      {
        after: async ({ agentId, routineId }, last) => {
          const all = this.over.filter(
            (each) =>
              agentId.equals(JUNO.id) && each.routineId === routineId.value,
          );

          return all.slice(
            last ? all.findIndex(({ id }) => id.equals(last)) + 1 : 0,
          );
        },
      },
      new RequestWakeUps(
        this.agents,
        ceiling,
        this.wakeUps.port,
        this.ids,
        AT_ONCE,
        this.clock,
      ),
      CALENDAR,
      this.clock,
    );
  }

  /** A turn of a routine is over. Nobody has heard of it yet. */
  ends(routineId: string, turn: string, how: Ended): void {
    const id = WakeUpId.of(`wake_${routineId}_${turn}`);
    const isLost = how === 'lapsed' || how === 'cancelled';

    this.over.push({
      routineId,
      id,
      state: isLost ? how : 'ended',
      outcome: isLost ? null : how,
    });
  }

  /** Its next three turns fail, and each is told. */
  async failsThreeTimes(routineId: string): Promise<void> {
    for (let time = 0; time < 3; time += 1) {
      const turn = `${this.over.length + 1}`;

      this.ends(routineId, turn, 'failed');
      await this.server().count([
        WakeUpCause.of({
          kind: 'routine',
          key: `routine:${routineId}:${turn}`,
          subject: 'Look',
          instruction: null,
          routine: RoutineId.of(routineId),
        }),
      ]);
    }
  }

  after(minutes: number): void {
    this.now = new Date(this.now.getTime() + minutes * MINUTE);
  }

  private known(id: AgentId, agent: Agent | null): Agent | null {
    return agent?.id.equals(id) ? agent : null;
  }
}

/** What was told of a routine, as one line for each. */
export const toldOf = (events: readonly DomainEvent[]): readonly string[] =>
  events.map((event) => {
    const said = [event.kind.replace('routine.', '')];

    if (
      event instanceof RoutineCameDue ||
      event instanceof RoutineChanged ||
      event instanceof RoutineCancelled ||
      event instanceof RoutinePaused ||
      event instanceof RoutineIdle
    ) {
      said.push(`${event.title}, ${event.place.key}`);
    }

    if (event instanceof RoutineCancelled) {
      said.push(`by ${event.by.kind} ${event.by.id ?? ''}`.trim());
    }

    if (event instanceof RoutineCameDue) {
      const [turn] = event.cause.key.split(':').slice(-1);

      said.push(`turn ${turn}${event.cause.late ? ' late' : ''}`);
    }

    return said.join(', ');
  });
