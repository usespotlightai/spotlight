import type { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { TeamCreated } from '@identity/domain/events/team-created.event';
import { TeamDeleted } from '@identity/domain/events/team-deleted.event';
import { TeamMemberJoined } from '@identity/domain/events/team-member-joined.event';
import { TeamUpdated } from '@identity/domain/events/team-updated.event';
import { AlreadyOnTheTeamError } from '@identity/domain/exceptions/already-on-the-team.error';
import { NotInTheWorkspaceError } from '@identity/domain/exceptions/not-in-the-workspace.error';
import { PersonSuspendedError } from '@identity/domain/exceptions/person-suspended.error';
import { TeamInUseError } from '@identity/domain/exceptions/team-in-use.error';
import { TeamOutsideWorkspaceError } from '@identity/domain/exceptions/team-outside-workspace.error';
import { TeamVersionConflictError } from '@identity/domain/exceptions/team-version-conflict.error';
import type { Dependents } from '@identity/domain/value-objects/dependents.vo';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import type { TeamName } from '@identity/domain/value-objects/team-name.vo';
import type { TeamOrigin } from '@identity/domain/value-objects/team-origin.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface Creation {
  readonly id: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly name: TeamName;
  readonly key?: TeamKey;
  readonly createdBy: UserId;
  readonly by: ChangeActor;
}

export class Team extends EventRecorder {
  private constructor(
    readonly id: TeamId,
    readonly workspaceId: WorkspaceId,
    readonly key: TeamKey,
    readonly name: TeamName,
    readonly origin: TeamOrigin,
    readonly members: readonly UserId[],
    readonly version: number,
    readonly isDeleted: boolean,
  ) {
    super();
  }

  static createAtSignUp(input: Creation): Team {
    const team = Team.make(input, 'sign-up');

    team.record(
      new TeamCreated(
        input.workspaceId,
        input.id,
        input.createdBy,
        team.origin,
        ConfigurationChange.created(team.whatChanged, input.by),
      ),
    );

    return team;
  }

  static create(input: Creation & { key: TeamKey }): Team {
    const team = Team.make(input, 'configuration');

    team.record(
      new TeamCreated(
        input.workspaceId,
        input.id,
        input.createdBy,
        team.origin,
        ConfigurationChange.created(team.whatChanged, input.by),
      ),
    );

    return team;
  }

  private static make(input: Creation, origin: TeamOrigin): Team {
    return new Team(
      input.id,
      input.workspaceId,
      input.key ?? TeamKey.from(input.name.value),
      input.name,
      origin,
      [input.createdBy],
      0,
      false,
    );
  }

  static rehydrate(input: {
    id: TeamId;
    workspaceId: WorkspaceId;
    key: TeamKey;
    name: TeamName;
    origin: TeamOrigin;
    members: readonly UserId[];
    version: number;
  }): Team {
    if (!Number.isInteger(input.version) || input.version < 0) {
      throw new InconsistentStateError(
        'team',
        `has an impossible version (${input.version})`,
      );
    }
    if (input.members.length === 0) {
      throw new InconsistentStateError('team', 'has no members at all');
    }

    return new Team(
      input.id,
      input.workspaceId,
      input.key,
      input.name,
      input.origin,
      input.members,
      input.version,
      false,
    );
  }

  hasMember(userId: UserId): boolean {
    return this.members.some((each) => each.equals(userId));
  }

  join(userId: UserId, workspace: Workspace): Team {
    this.assertIn(workspace);

    if (!workspace.isListed(userId)) {
      throw new NotInTheWorkspaceError();
    }
    if (this.hasMember(userId)) {
      return this;
    }

    const joined = this.with({ members: [...this.members, userId] });

    joined.record(new TeamMemberJoined(this.id, userId));

    return joined;
  }

  addMember(userId: UserId, workspace: Workspace): Team {
    if (this.hasMember(userId)) {
      throw new AlreadyOnTheTeamError(this.name.value);
    }

    this.assertIn(workspace);

    if (workspace.isSuspended(userId)) {
      throw new PersonSuspendedError();
    }
    if (!workspace.hasMember(userId)) {
      throw new NotInTheWorkspaceError();
    }

    return this.join(userId, workspace);
  }

  private assertIn(workspace: Workspace): void {
    if (!workspace.id.equals(this.workspaceId)) {
      throw new TeamOutsideWorkspaceError(this.id.value);
    }
  }

  assertVersion(version: number): void {
    if (version !== this.version) {
      throw new TeamVersionConflictError(this.id.value);
    }
  }

  update(definition: { key: TeamKey; name: TeamName }, by: ChangeActor): Team {
    this.assertNotDeleted();

    if (!definition.key.equals(this.key)) {
      const because = `cannot change its key to ${definition.key.value}`;

      throw new ImmutableFieldError(
        'key',
        because,
        `Team ${this.key.value} ${because}.`,
      );
    }

    if (definition.name.equals(this.name)) {
      return this;
    }

    const updated = this.with({ name: definition.name });

    updated.record(
      new TeamUpdated(
        this.workspaceId,
        this.id,
        this.key,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return updated;
  }

  delete(dependents: Dependents, by: ChangeActor): Team {
    this.assertNotDeleted();

    if (!dependents.isEmpty) {
      throw new TeamInUseError(this.key.value, dependents);
    }

    const deleted = this.with({ deleted: true });

    deleted.record(
      new TeamDeleted(
        this.workspaceId,
        this.id,
        this.key,
        ConfigurationChange.deleted(this.whatChanged, by),
      ),
    );

    return deleted;
  }

  private get whatChanged() {
    return {
      resource: 'team' as const,
      id: this.id.value,
      key: this.key.value,
    };
  }

  equals(other: Team): boolean {
    return this.id.equals(other.id);
  }

  private assertNotDeleted(): void {
    if (this.isDeleted) {
      throw new InconsistentStateError(
        'team',
        'was changed after it was deleted',
      );
    }
  }

  private with(
    over: Partial<Pick<Team, 'name' | 'members'>> & { deleted?: boolean },
  ): Team {
    const next = new Team(
      this.id,
      this.workspaceId,
      this.key,
      over.name ?? this.name,
      this.origin,
      over.members ?? this.members,
      this.version,
      over.deleted ?? this.isDeleted,
    );
    next.inheritEvents(this);

    return next;
  }
}
