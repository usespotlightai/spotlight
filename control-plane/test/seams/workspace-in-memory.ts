// A workspace, its teams and its invites as the database keeps them: a save that read an older version is refused.
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { WorkspaceInvite } from '@identity/domain/aggregates/workspace-invite.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { AlreadyInvitedError } from '@identity/domain/exceptions/already-invited.error';
import { InviteVersionConflictError } from '@identity/domain/exceptions/invite-version-conflict.error';
import { TeamVersionConflictError } from '@identity/domain/exceptions/team-version-conflict.error';
import { WorkspaceVersionConflictError } from '@identity/domain/exceptions/workspace-version-conflict.error';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceInviteRepository } from '@identity/domain/repositories/workspace-invite.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

export class WorkspaceInMemory {
  readonly events: DomainEvent[] = [];
  readonly invites: WorkspaceInvite[] = [];

  // While a request is told to work on what it loaded before, this is what it loaded.
  loaded: Workspace | null = null;

  // Runs once, right after the next read of an invite.
  afterInviteRead: (() => Promise<void>) | null = null;

  constructor(
    public workspace: Workspace,
    public team: Team,
  ) {}

  readonly workspaces = partial<WorkspaceRepository>({
    find: async () => this.loaded ?? this.workspace,
    findBySlug: async () => this.loaded ?? this.workspace,
    findLocked: async () => this.loaded ?? this.workspace,
    save: async (saved) => {
      if (saved.version !== this.workspace.version) {
        throw new WorkspaceVersionConflictError(saved.slug.value);
      }

      this.events.push(...saved.pullEvents());
      this.workspace = Workspace.rehydrate({
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        // One row for each person: the last one written stays.
        members: [
          ...new Map(
            saved.members.map((each) => [each.userId.value, each] as const),
          ).values(),
        ],
        version: saved.version + 1,
      });
    },
  });

  readonly teams = partial<TeamRepository>({
    find: async (id) => (this.team.id.equals(id) ? this.team : null),
    ofWorkspace: async () => [this.team],
    save: async (saved) => {
      if (saved.version !== this.team.version) {
        throw new TeamVersionConflictError(saved.id.value);
      }

      this.events.push(...saved.pullEvents());
      this.team = Team.rehydrate({
        id: saved.id,
        workspaceId: saved.workspaceId,
        key: saved.key,
        name: saved.name,
        origin: saved.origin,
        members: saved.members,
        version: saved.version + 1,
      });
    },
  });

  readonly inviteRepository = partial<WorkspaceInviteRepository>({
    find: (id) => this.invite((each) => each.id.equals(id)),
    withToken: (hash) => this.invite((each) => each.tokenHash.equals(hash)),
    latestTo: (_, email) => this.invite((each) => each.email.equals(email)),
    add: async (added) => {
      if (
        this.invites.some(
          (each) => each.email.equals(added.email) && !each.ended,
        )
      ) {
        throw new AlreadyInvitedError(added.email.value);
      }

      this.events.push(...added.pullEvents());
      this.invites.push(WorkspaceInvite.rehydrate(added));
    },
    save: async (saved) => {
      const at = this.invites.findIndex((each) => each.id.equals(saved.id));

      if (this.invites[at]?.version !== saved.version) {
        throw new InviteVersionConflictError(saved.id.value);
      }

      this.events.push(...saved.pullEvents());
      this.invites[at] = WorkspaceInvite.rehydrate({
        ...saved,
        version: saved.version + 1,
      });
    },
  });

  // The one sent last, as the database orders them.
  private async invite(
    wanted: (each: WorkspaceInvite) => boolean,
  ): Promise<WorkspaceInvite | null> {
    const found = this.invites
      .filter(wanted)
      .reduce<WorkspaceInvite | null>(
        (last, each) => (last && last.invitedAt > each.invitedAt ? last : each),
        null,
      );
    const then = this.afterInviteRead;

    this.afterInviteRead = null;
    await then?.();

    return found;
  }
}
