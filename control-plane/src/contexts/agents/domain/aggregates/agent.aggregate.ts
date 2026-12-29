import { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import { AgentChanged } from '@agents/domain/events/agent-changed.event';
import { AgentCreated } from '@agents/domain/events/agent-created.event';
import { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import { AgentResumed } from '@agents/domain/events/agent-resumed.event';
import { AgentVersionConflictError } from '@agents/domain/exceptions/agent-version-conflict.error';
import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import {
  AgentRights,
  type TeamStanding,
} from '@agents/domain/services/agent-rights';
import type { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import type { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import type { AgentManager } from '@agents/domain/value-objects/agent-manager.vo';
import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import type { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import type { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import type { AgentStanding } from '@agents/domain/value-objects/agent-standing';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import type { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutinePlans } from '@agents/domain/value-objects/routine-plans.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import type { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import { repeatedIn } from '@shared-kernel/domain/distinct';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface AgentSettings {
  readonly name: AgentName;
  readonly role: AgentRole;
  readonly look: AgentLook;
  readonly prompt: AgentPrompt;
  // Null until its team has something to run it on.
  readonly harness: HarnessId | null;
  // Null for the harness's own default.
  readonly model: HarnessModel | null;
  readonly effort: Effort | null;
  // Null for every repository of its team.
  readonly repositories: readonly Repository[] | null;
  readonly tools: readonly ToolGrant[];
  readonly tasks: TaskPolicy;
  readonly monthlyCeiling: MonthlyCeiling;
  // Only the routines that Terraform declares.
  readonly routines: readonly RoutineDefinition[];
}

interface Props extends AgentSettings {
  readonly id: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly key: AgentKey;
  readonly paused: boolean;
  // Null when it is not paused, or was before Spotlight kept the time.
  readonly pausedAt: Date | null;
  readonly managedBy: AgentManager;
  readonly createdAt: Date;
  readonly version: number;
}

interface State extends Props {
  readonly deleted: boolean;
}

/** An agent as Terraform declares it. Without a look or a harness, it keeps the one it has. A new one gets a look that no teammate has, and the harness that the app would give it. */
export interface AgentDefinition extends Omit<AgentSettings, 'look'> {
  readonly key: AgentKey;
  readonly look: AgentLook | null;
}

/** What a person changes of an agent in the app. What is left out stays as it is. */
export interface AgentChanges {
  readonly name?: AgentName;
  readonly role?: AgentRole;
  readonly look?: AgentLook;
  readonly prompt?: AgentPrompt;
  readonly harness?: HarnessId;
  readonly model?: HarnessModel | null;
  readonly effort?: Effort | null;
  readonly tools?: readonly ToolGrant[];
  readonly lines?: readonly LineKey[];
  readonly monthlyCeiling?: MonthlyCeiling;
}

interface Made {
  readonly at: Date;
  readonly by: ChangeActor;
}

const namedOnce = (field: string, names: readonly string[]): void => {
  const twice = repeatedIn(names);

  if (twice !== null) {
    throw new InvalidAgentError([field], `must name ${twice} only once`);
  }
};

const assertSettings = (settings: AgentSettings): void => {
  if (!settings.harness && (settings.model ?? settings.effort)) {
    throw new InvalidAgentError(['model'], 'needs a harness. Choose one first');
  }

  namedOnce(
    'tools',
    settings.tools.map((each) => each.value),
  );
  namedOnce(
    'lines',
    settings.tasks.lines.map((each) => each.value),
  );
  namedOnce(
    'repositories',
    (settings.repositories ?? []).map((each) => each.value.toLowerCase()),
  );
  namedOnce(
    'routines',
    settings.routines.map((each) => each.key),
  );
};

/** A named agent of a team: who it is, what it runs on, and what it may use and spend. */
export class Agent extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  /** Adds an agent in the app. What it may use starts empty, whoever adds it. */
  static add(
    input: Made & {
      id: AgentId;
      workspaceId: WorkspaceId;
      teamId: TeamId;
      name: AgentName;
      role: AgentRole;
      // Null for one that no teammate has.
      look: AgentLook | null;
      // Those its team can use now.
      harnesses: readonly HarnessId[];
      roster: AgentRoster;
      standing: TeamStanding;
    },
  ): Agent {
    AgentRights.assertAdds(input.standing);

    return Agent.joining(input.roster, input, {
      id: input.id,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      key: input.roster.freeKey(input.name),
      name: input.name,
      role: input.role,
      look: input.look ?? input.roster.freeLook(),
      prompt: AgentPrompt.none,
      harness: input.roster.harnessFrom(input.harnesses),
      model: null,
      effort: null,
      repositories: null,
      tools: [],
      tasks: TaskPolicy.withDefaults({}),
      monthlyCeiling: MonthlyCeiling.byDefault,
      routines: [],
      managedBy: 'app',
    });
  }

  /** Adds an agent that Terraform declares and manages. */
  static declare(
    input: Made & {
      id: AgentId;
      workspaceId: WorkspaceId;
      teamId: TeamId;
      definition: AgentDefinition;
      // Those its team can use now.
      harnesses: readonly HarnessId[];
      roster: AgentRoster;
    },
  ): Agent {
    RoutinePlans.of({ planned: 0, declared: 0 }).assertMayDeclare(
      input.definition.routines.length,
    );

    return Agent.joining(input.roster, input, {
      ...input.definition,
      id: input.id,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      look: input.definition.look ?? input.roster.freeLook(),
      harness:
        input.definition.harness ?? input.roster.harnessFrom(input.harnesses),
      managedBy: 'terraform',
    });
  }

  static rehydrate(input: Props): Agent {
    if (input.version < 1) {
      throw new InconsistentStateError('agent', 'was stored without a version');
    }

    return new Agent({ ...input, deleted: false });
  }

  private static joining(
    roster: AgentRoster,
    { at, by }: Made,
    props: Omit<Props, 'paused' | 'pausedAt' | 'version' | 'createdAt'>,
  ): Agent {
    roster.assertRoomFor(props.key);
    assertSettings(props);

    const created = new Agent({
      ...props,
      paused: false,
      pausedAt: null,
      createdAt: at,
      version: 0,
      deleted: false,
    });

    created.record(
      new AgentCreated(
        created.id,
        created.workspaceId,
        created.teamId,
        created.name,
        at,
        ConfigurationChange.created(created.whatChanged, by),
      ),
    );

    return created;
  }

  assertVersion(version: number): void {
    if (version !== this.version) {
      throw new AgentVersionConflictError(this.name.value);
    }
  }

  rightsOf(standing: TeamStanding): AgentRights {
    return AgentRights.over(this, standing);
  }

  change(changes: AgentChanges, standing: TeamStanding, made: Made): Agent {
    const { tools, lines, monthlyCeiling, ...described } = changes;
    const rights = this.rightsOf(standing);

    if (tools ?? lines ?? monthlyCeiling) {
      rights.assertLimits();
    } else {
      rights.assertDescribes();
    }

    return this.changed(
      {
        ...this.withoutModelOfOther(changes.harness),
        ...described,
        ...(tools && { tools }),
        ...(lines && { tasks: this.tasks.on(lines) }),
        ...(monthlyCeiling && { monthlyCeiling }),
      },
      made,
    );
  }

  /**
   * Takes over what Terraform declares, and lets Terraform manage the agent from now on. Planned: how many routines and
   * follow-ups it has from the app.
   */
  adopt(definition: AgentDefinition, planned: number, made: Made): Agent {
    RoutinePlans.of({
      planned,
      declared: this.routines.length,
    }).assertMayDeclare(definition.routines.length);

    if (this.managedBy === 'terraform') {
      return this.changed(this.declared(definition), made);
    }

    const adopted = this.with({
      ...this.declared(definition),
      managedBy: 'terraform',
    });

    adopted.record(
      new AgentAdopted(
        adopted.id,
        adopted.workspaceId,
        adopted.teamId,
        adopted.name,
        made.at,
        ConfigurationChange.updated(adopted.whatChanged, made.by),
      ),
    );

    return adopted;
  }

  /** Stops it from starting anything by itself. It still answers people. */
  pause(standing: TeamStanding, made: Made): Agent {
    this.rightsOf(standing).assertPauses();

    return this.paused
      ? this
      : this.changed({ paused: true, pausedAt: made.at }, made);
  }

  resume(standing: TeamStanding, made: Made): Agent {
    this.rightsOf(standing).assertPauses();

    if (!this.paused) {
      return this;
    }

    const resumed = this.changed({ paused: false, pausedAt: null }, made);

    resumed.record(
      new AgentResumed(
        this.id,
        this.workspaceId,
        this.teamId,
        this.pausedAt,
        made.at,
      ),
    );

    return resumed;
  }

  /** Takes the first harness its team can use, unless it has one. */
  settleHarness(usable: readonly HarnessId[], made: Made): Agent {
    const harness = firstOf(usable);

    return this.harness || !harness ? this : this.changed({ harness }, made);
  }

  delete(standing: TeamStanding, made: Made): Agent {
    this.rightsOf(standing).assertLimits();

    return this.remove(made);
  }

  /** Deletes it with its team, or because Terraform no longer declares it. */
  remove({ at, by }: Made): Agent {
    const deleted = this.with({ deleted: true });

    deleted.record(
      new AgentDeleted(
        this.id,
        this.workspaceId,
        this.teamId,
        this.name,
        at,
        ConfigurationChange.deleted(this.whatChanged, by),
      ),
    );

    return deleted;
  }

  get id(): AgentId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get key(): AgentKey {
    return this.state.key;
  }

  get name(): AgentName {
    return this.state.name;
  }

  get role(): AgentRole {
    return this.state.role;
  }

  get look(): AgentLook {
    return this.state.look;
  }

  get prompt(): AgentPrompt {
    return this.state.prompt;
  }

  get harness(): HarnessId | null {
    return this.state.harness;
  }

  get model(): HarnessModel | null {
    return this.state.model;
  }

  get effort(): Effort | null {
    return this.state.effort;
  }

  get repositories(): readonly Repository[] | null {
    return this.state.repositories;
  }

  get tools(): readonly ToolGrant[] {
    return this.state.tools;
  }

  get tasks(): TaskPolicy {
    return this.state.tasks;
  }

  get monthlyCeiling(): MonthlyCeiling {
    return this.state.monthlyCeiling;
  }

  get routines(): readonly RoutineDefinition[] {
    return this.state.routines;
  }

  /** Whether it starts things by itself. A pause wins over the ceiling. */
  standing(atCeiling: boolean): AgentStanding {
    if (this.paused) {
      return 'paused';
    }

    return atCeiling ? 'at-ceiling' : 'active';
  }

  get pausedAt(): Date | null {
    return this.state.pausedAt;
  }

  get paused(): boolean {
    return this.state.paused;
  }

  get managedBy(): AgentManager {
    return this.state.managedBy;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get isDeleted(): boolean {
    return this.state.deleted;
  }

  private declared(definition: AgentDefinition): AgentSettings {
    const { key, look, harness, ...settings } = definition;

    if (!key.equals(this.key)) {
      const because = `can’t change from ${this.key.value} to ${key.value}. Replace the agent instead`;

      throw new ImmutableFieldError(
        'key',
        because,
        `The key of an agent ${because}.`,
      );
    }

    return {
      ...settings,
      look: look ?? this.look,
      harness: harness ?? this.harness,
    };
  }

  // A model and its effort belong to one harness.
  private withoutModelOfOther(
    harness: HarnessId | undefined,
  ): Partial<AgentSettings> {
    return harness && !(this.harness?.equals(harness) ?? false)
      ? { model: null, effort: null }
      : {};
  }

  private get whatChanged() {
    return {
      resource: 'agent' as const,
      id: this.id.value,
      key: this.key.value,
    };
  }

  private changed(change: Partial<State>, { at, by }: Made): Agent {
    const next = this.with(change);

    next.record(
      new AgentChanged(
        next.id,
        next.workspaceId,
        next.teamId,
        next.name,
        at,
        ConfigurationChange.updated(next.whatChanged, by),
      ),
    );

    return next;
  }

  private with(change: Partial<State>): Agent {
    if (this.isDeleted) {
      throw new InconsistentStateError(
        'agent',
        'was changed after it was deleted',
      );
    }

    const state = { ...this.state, ...change };

    assertSettings(state);

    const next = new Agent(state);

    next.inheritEvents(this);

    return next;
  }
}
