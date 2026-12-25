import { WorkspaceCreated } from '@identity/domain/events/workspace-created.event';
import { WorkspaceDeleted } from '@identity/domain/events/workspace-deleted.event';
import { WorkspaceMemberJoined } from '@identity/domain/events/workspace-member-joined.event';
import { WorkspaceMemberLeft } from '@identity/domain/events/workspace-member-left.event';
import { WorkspaceMemberRoleChanged } from '@identity/domain/events/workspace-member-role-changed.event';
import { WorkspaceMemberSuspended } from '@identity/domain/events/workspace-member-suspended.event';
import { WorkspaceMemberUnsuspended } from '@identity/domain/events/workspace-member-unsuspended.event';
import { WorkspaceUpdated } from '@identity/domain/events/workspace-updated.event';
import { LastOwnerError } from '@identity/domain/exceptions/last-owner.error';
import { NotYoursToInviteError } from '@identity/domain/exceptions/not-yours-to-invite.error';
import { RoleAssignmentDeniedError } from '@identity/domain/exceptions/role-assignment-denied.error';
import { TeamOutsideWorkspaceError } from '@identity/domain/exceptions/team-outside-workspace.error';
import { WorkspaceInUseError } from '@identity/domain/exceptions/workspace-in-use.error';
import { WorkspaceVersionConflictError } from '@identity/domain/exceptions/workspace-version-conflict.error';
import {
  leaveDenial,
  suspensionDenial,
} from '@identity/domain/services/member-suspension';
import {
  assignableRoles,
  type RoleAssignmentContext,
  roleAssignmentDenial,
} from '@identity/domain/services/role-assignment';
import type { Dependents } from '@identity/domain/value-objects/dependents.vo';
import { InviteSpec } from '@identity/domain/value-objects/invite-spec.vo';
import { IssuedTokenGrant } from '@identity/domain/value-objects/issued-token-grant.vo';
import { Permissions } from '@identity/domain/value-objects/permissions.vo';
import type { SignupSurvey } from '@identity/domain/value-objects/signup-survey.vo';
import type { TeamName } from '@identity/domain/value-objects/team-name.vo';
import type { TeamOrigin } from '@identity/domain/value-objects/team-origin.vo';
import type { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import type { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import {
  PersonPrincipal,
  type Principal,
} from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORKSPACE_SETUP_STATUSES = ['pending', 'done'] as const;

export type WorkspaceSetupStatus = (typeof WORKSPACE_SETUP_STATUSES)[number];

export interface WorkspaceMember {
  readonly userId: UserId;
  readonly role: WorkspaceRole;
  readonly suspendedAt: Date | null;
}

export interface WorkspaceDefinition {
  readonly name: WorkspaceName;
  readonly slug: WorkspaceSlug;
  readonly outboundHosts: HostAllowList;
}

interface TeamOfWorkspace {
  readonly id: TeamId;
  readonly workspaceId: WorkspaceId;
}

const isActive = (member: Pick<WorkspaceMember, 'suspendedAt'>): boolean =>
  member.suspendedAt === null;

const isActiveOwner = (member: WorkspaceMember): boolean =>
  isActive(member) && member.role.isOwner;

export class Workspace extends EventRecorder {
  private constructor(
    readonly id: WorkspaceId,
    readonly name: WorkspaceName,
    readonly slug: WorkspaceSlug,
    readonly outboundHosts: HostAllowList,
    readonly members: readonly WorkspaceMember[],
    readonly firstTeamPending: boolean,
    readonly version: number,
    readonly isDeleted: boolean,
  ) {
    super();
  }

  static create(input: {
    id: WorkspaceId;
    name: WorkspaceName;
    slug: WorkspaceSlug;
    outboundHosts?: HostAllowList;
    owner: UserId;
    firstTeam?: { id: TeamId; name: TeamName };
    survey?: SignupSurvey;
    by: ChangeActor;
  }): Workspace {
    const created = new Workspace(
      input.id,
      input.name,
      input.slug,
      input.outboundHosts ?? HostAllowList.none,
      [{ userId: input.owner, role: WorkspaceRole.owner, suspendedAt: null }],
      input.firstTeam !== undefined,
      0,
      false,
    );

    created.record(
      new WorkspaceCreated(
        input.id,
        input.owner,
        input.firstTeam ?? null,
        ConfigurationChange.created(created.whatChanged, input.by),
        input.survey ?? null,
      ),
    );

    return created;
  }

  static rehydrate(input: {
    id: WorkspaceId;
    name: WorkspaceName;
    slug: WorkspaceSlug;
    outboundHosts?: HostAllowList;
    members: readonly WorkspaceMember[];
    firstTeamPending?: boolean;
    version: number;
  }): Workspace {
    if (!Number.isInteger(input.version) || input.version < 0) {
      throw new InconsistentStateError(
        'workspace',
        `has an impossible version (${input.version})`,
      );
    }
    if (input.members.length === 0) {
      throw new InconsistentStateError('workspace', 'has no members at all');
    }
    if (!input.members.some((member) => isActiveOwner(member))) {
      throw new InconsistentStateError('workspace', 'has nobody who owns it');
    }

    return new Workspace(
      input.id,
      input.name,
      input.slug,
      input.outboundHosts ?? HostAllowList.none,
      input.members,
      input.firstTeamPending ?? false,
      input.version,
      false,
    );
  }

  assertVersion(version: number): void {
    if (version !== this.version) {
      throw new WorkspaceVersionConflictError(this.slug.value);
    }
  }

  update(definition: WorkspaceDefinition, by: ChangeActor): Workspace {
    this.assertNotDeleted();

    if (!definition.slug.equals(this.slug)) {
      const because = `cannot change its slug to ${definition.slug.value}`;

      throw new ImmutableFieldError(
        'slug',
        because,
        `Workspace ${this.slug.value} ${because}.`,
      );
    }

    if (this.hasDefinition(definition)) {
      return this;
    }

    const updated = this.with({
      members: this.members,
      name: definition.name,
      outboundHosts: definition.outboundHosts,
    });

    updated.record(
      new WorkspaceUpdated(
        this.id,
        definition.name,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return updated;
  }

  delete(remaining: Dependents, by: ChangeActor): Workspace {
    this.assertNotDeleted();

    if (!remaining.isEmpty) {
      throw new WorkspaceInUseError(this.slug.value, remaining);
    }

    const deleted = this.with({ members: this.members, deleted: true });

    deleted.record(
      new WorkspaceDeleted(
        this.id,
        this.slug,
        ConfigurationChange.deleted(this.whatChanged, by),
      ),
    );

    return deleted;
  }

  get setupStatus(): WorkspaceSetupStatus {
    return this.firstTeamPending ? 'pending' : 'done';
  }

  teamCreated(origin: TeamOrigin): Workspace {
    this.assertNotDeleted();

    return this.firstTeamPending && origin === 'sign-up'
      ? this.with({ members: this.members, firstTeamPending: false })
      : this;
  }

  private hasDefinition(definition: WorkspaceDefinition): boolean {
    return (
      definition.name.equals(this.name) &&
      definition.outboundHosts.equals(this.outboundHosts)
    );
  }

  private assertNotDeleted(): void {
    if (this.isDeleted) {
      throw new InconsistentStateError(
        'workspace',
        'was changed after it was deleted',
      );
    }
  }

  private memberOf(userId: UserId): WorkspaceMember | null {
    return this.members.find((each) => each.userId.equals(userId)) ?? null;
  }

  roleOf(userId: UserId): WorkspaceRole | null {
    return this.memberOf(userId)?.role ?? null;
  }

  isListed(userId: UserId): boolean {
    return this.memberOf(userId) !== null;
  }

  isSuspended(userId: UserId): boolean {
    const member = this.memberOf(userId);

    return member !== null && !isActive(member);
  }

  static isAdministrator(
    member: Pick<WorkspaceMember, 'role' | 'suspendedAt'> | null,
  ): boolean {
    return Workspace.permissionsOf(member).isAdmin;
  }

  private static permissionsOf(
    member: Pick<WorkspaceMember, 'role' | 'suspendedAt'> | null,
  ): Permissions {
    return member && isActive(member)
      ? Permissions.ofRole(member.role)
      : Permissions.none;
  }

  isAdministeredBy(userId: UserId): boolean {
    return this.permissionsFor(PersonPrincipal.of(userId)).isAdmin;
  }

  hasMember(userId: UserId): boolean {
    return this.permissionsFor(PersonPrincipal.of(userId)).reads;
  }

  permissionsFor(principal: Principal): Permissions {
    if (this.isDeleted) {
      return Permissions.none;
    }

    if (principal.kind === 'token') {
      return principal.workspaceId.equals(this.id)
        ? Permissions.ofScopes(IssuedTokenGrant.of(principal).scopes)
        : Permissions.none;
    }

    return Workspace.permissionsOf(this.memberOf(principal.userId));
  }

  private get whatChanged() {
    return {
      resource: 'workspace' as const,
      id: this.id.value,
      key: this.slug.value,
    };
  }

  private isLastOwner(userId: UserId): boolean {
    const owners = this.members.filter(isActiveOwner);

    return owners.length === 1 && owners[0]?.userId.equals(userId);
  }

  private assignmentContext(target: UserId, by: UserId): RoleAssignmentContext {
    return {
      callerRole: this.hasMember(by) ? this.roleOf(by) : null,
      memberRole: this.roleOf(target),
      isLastOwner: this.isLastOwner(target),
      isSelf: target.equals(by),
    };
  }

  assignableRolesFor(target: UserId, by: UserId): readonly WorkspaceRole[] {
    return this.isSuspended(target)
      ? []
      : assignableRoles(this.assignmentContext(target, by));
  }

  mayBeSuspended(target: UserId, by: UserId): boolean {
    return (
      this.isListed(target) &&
      !this.isSuspended(target) &&
      suspensionDenial(this.assignmentContext(target, by)) === null
    );
  }

  mayBeUnsuspended(target: UserId, by: UserId): boolean {
    return (
      this.isSuspended(target) &&
      suspensionDenial(this.assignmentContext(target, by)) === null
    );
  }

  mayLeave(userId: UserId): boolean {
    return (
      this.hasMember(userId) &&
      leaveDenial(this.assignmentContext(userId, userId)) === null
    );
  }

  changeRole(target: UserId, role: WorkspaceRole, by: UserId): Workspace {
    const context = this.assignmentContext(target, by);
    const denial = roleAssignmentDenial(context, role);

    if (denial === 'last-owner') {
      throw new LastOwnerError();
    }
    if (denial) {
      throw new RoleAssignmentDeniedError(denial);
    }

    if (this.isSuspended(target)) {
      throw new RoleAssignmentDeniedError('suspended-member');
    }

    const was = context.memberRole;

    if (!was || was.equals(role)) {
      return this;
    }

    const changed = this.with({
      members: this.members.map((each) =>
        each.userId.equals(target) ? { ...each, role } : each,
      ),
    });

    changed.record(
      new WorkspaceMemberRoleChanged(this.id, target, was, role, by),
    );

    return changed;
  }

  private assertMaySuspend(target: UserId, by: UserId): void {
    const denial = suspensionDenial(this.assignmentContext(target, by));

    if (denial === 'last-owner') {
      throw new LastOwnerError();
    }
    if (denial) {
      throw new RoleAssignmentDeniedError(denial);
    }
  }

  suspend(target: UserId, by: UserId, at: Date): Workspace {
    this.assertMaySuspend(target, by);

    if (this.isSuspended(target)) {
      return this;
    }

    const suspended = this.with({
      members: this.members.map((each) =>
        each.userId.equals(target) ? { ...each, suspendedAt: at } : each,
      ),
    });

    suspended.record(new WorkspaceMemberSuspended(this.id, target, by, at));

    return suspended;
  }

  unsuspend(target: UserId, by: UserId, at: Date): Workspace {
    this.assertMaySuspend(target, by);

    if (!this.isSuspended(target)) {
      return this;
    }

    const unsuspended = this.with({
      members: this.members.map((each) =>
        each.userId.equals(target) ? { ...each, suspendedAt: null } : each,
      ),
    });

    unsuspended.record(new WorkspaceMemberUnsuspended(this.id, target, by, at));

    return unsuspended;
  }

  leave(by: UserId, at: Date): Workspace {
    const denial = leaveDenial(this.assignmentContext(by, by));

    if (denial === 'last-owner') {
      throw new LastOwnerError();
    }
    if (denial || this.isSuspended(by)) {
      throw new RoleAssignmentDeniedError('not-a-member');
    }

    const left = this.with({
      members: this.members.map((each) =>
        each.userId.equals(by) ? { ...each, suspendedAt: at } : each,
      ),
    });

    left.record(new WorkspaceMemberLeft(this.id, by, at));

    return left;
  }

  join(userId: UserId, role: WorkspaceRole): Workspace {
    if (this.isListed(userId)) {
      return this;
    }

    const joined = this.with({
      members: [...this.members, { userId, role, suspendedAt: null }],
    });

    joined.record(new WorkspaceMemberJoined(this.id, userId, role));

    return joined;
  }

  inviteSpec(input: {
    role: WorkspaceRole;
    teams: readonly TeamId[];
    among: readonly TeamOfWorkspace[];
  }): InviteSpec {
    if (input.role.isOwner) {
      throw new NotYoursToInviteError();
    }

    const outside = input.teams.find(
      (teamId) =>
        !input.among.some(
          (team) => team.id.equals(teamId) && team.workspaceId.equals(this.id),
        ),
    );

    if (outside) {
      throw new TeamOutsideWorkspaceError(outside.value);
    }

    return InviteSpec.of(input.role, input.teams);
  }

  private with(over: {
    members: readonly WorkspaceMember[];
    name?: WorkspaceName;
    outboundHosts?: HostAllowList;
    firstTeamPending?: boolean;
    deleted?: boolean;
  }): Workspace {
    const next = new Workspace(
      this.id,
      over.name ?? this.name,
      this.slug,
      over.outboundHosts ?? this.outboundHosts,
      over.members,
      over.firstTeamPending ?? this.firstTeamPending,
      this.version,
      over.deleted ?? this.isDeleted,
    );
    next.inheritEvents(this);

    return next;
  }

  equals(other: Workspace): boolean {
    return this.id.equals(other.id);
  }
}
