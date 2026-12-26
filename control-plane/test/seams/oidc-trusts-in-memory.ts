// The OIDC trusts and tokens of a workspace as the database keeps them: a save that read an older version is refused, and what ended is gone.
import { OidcTrust } from '@identity/domain/aggregates/oidc-trust.aggregate';
import { WorkspaceToken } from '@identity/domain/aggregates/workspace-token.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { OidcTrustVersionConflictError } from '@identity/domain/exceptions/oidc-trust-version-conflict.error';
import { WorkspaceTokenVersionConflictError } from '@identity/domain/exceptions/workspace-token-version-conflict.error';
import type { OidcTrustRepository } from '@identity/domain/repositories/oidc-trust.repository';
import type { WorkspaceTokenRepository } from '@identity/domain/repositories/workspace-token.repository';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const ACME_ID = WorkspaceId.of('ws_1');

const JOINED = new Date('2026-09-01T09:00:00.000Z');

// Leon owns the workspace, Ada is an admin, Max a member, and Eve an admin who is suspended.
export const acme = (isAdaSuspended = false): Workspace =>
  Workspace.rehydrate({
    id: ACME_ID,
    name: WorkspaceName.of('Acme'),
    slug: WorkspaceSlug.of('acme'),
    members: [
      {
        userId: UserId.of('leon'),
        role: WorkspaceRole.owner,
        suspendedAt: null,
      },
      {
        userId: UserId.of('ada'),
        role: WorkspaceRole.admin,
        suspendedAt: isAdaSuspended ? JOINED : null,
      },
      {
        userId: UserId.of('max'),
        role: WorkspaceRole.member,
        suspendedAt: null,
      },
      {
        userId: UserId.of('eve'),
        role: WorkspaceRole.admin,
        suspendedAt: JOINED,
      },
    ],
    version: 0,
  });

export class TrustsInMemory {
  readonly events: DomainEvent[] = [];
  readonly #trusts = new Map<string, OidcTrust>();
  readonly #tokens = new Map<string, WorkspaceToken>();

  readonly trusts = partial<OidcTrustRepository>({
    find: async (id) => this.#trusts.get(id.value) ?? null,
    findLocked: async (id) => this.#trusts.get(id.value) ?? null,
    add: async (added) => {
      this.events.push(...added.pullEvents());
      this.kept(added, 0);
    },
    save: async (saved) => {
      if (this.#trusts.get(saved.id.value)?.version !== saved.version) {
        throw new OidcTrustVersionConflictError(saved.id.value);
      }

      this.events.push(...saved.pullEvents());

      if (saved.isDeleted) {
        this.#trusts.delete(saved.id.value);
      } else {
        this.kept(saved, saved.version + 1);
      }
    },
  });

  readonly tokens = partial<WorkspaceTokenRepository>({
    find: async (id) => this.#tokens.get(id.value) ?? null,
    findByHash: async (hash) =>
      this.stored.find((each) => each.hash.equals(hash)) ?? null,
    issuedByTrust: async (trustId) =>
      this.stored.filter((each) => each.issuedByTrustId?.equals(trustId)),
    dueToExpireBy: async (now) =>
      this.stored.filter(
        (each) =>
          each.issuedByTrustId !== null &&
          each.expiresAt !== null &&
          each.expiresAt <= now,
      ),
    add: async (added) => {
      this.events.push(...added.pullEvents());
      this.#tokens.set(added.id.value, added);
    },
    save: async (saved) => {
      if (this.#tokens.get(saved.id.value)?.version !== saved.version) {
        throw new WorkspaceTokenVersionConflictError(saved.id.value);
      }

      this.events.push(...saved.pullEvents());

      if (saved.isRevoked) {
        this.#tokens.delete(saved.id.value);
      }
    },
  });

  get trust(): OidcTrust | null {
    return [...this.#trusts.values()][0] ?? null;
  }

  get stored(): readonly WorkspaceToken[] {
    return [...this.#tokens.values()];
  }

  private kept(trust: OidcTrust, version: number): void {
    this.#trusts.set(
      trust.id.value,
      OidcTrust.rehydrate({
        id: trust.id,
        workspaceId: trust.workspaceId,
        key: trust.key,
        workload: trust.workload,
        scopes: trust.scopes,
        lifetime: trust.lifetime,
        description: trust.description,
        createdBy: trust.createdBy,
        createdAt: trust.createdAt,
        version,
        grantVersion: trust.grantVersion,
      }),
    );
  }
}
