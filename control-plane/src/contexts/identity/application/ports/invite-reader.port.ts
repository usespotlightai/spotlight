import type { PersonRef } from '@identity/application/read-models/person-ref';
import type { TeamRef } from '@identity/application/read-models/team-ref';
import type { InviteStatus } from '@identity/domain/lifecycles/workspace-invite.lifecycle';
import type { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import type { InvitableRoleName } from '@identity/domain/value-objects/invite-spec.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const INVITE_READER = Symbol('INVITE_READER');

export interface InviteSummary {
  readonly id: string;
  readonly email: string;
  readonly role: InvitableRoleName;
  readonly teams: readonly TeamRef[];
  readonly invitedBy: PersonRef | null;
  readonly invitedAt: Date;
  readonly expiresAt: Date;
}

export interface InvitePreview {
  readonly email: EmailAddress;
  readonly workspaceName: string;
  readonly invitedBy: string | null;
  readonly role: InvitableRoleName;
  readonly teamNames: readonly string[];
  readonly status: InviteStatus;
}

export interface InviteReaderPort {
  pendingInWorkspace(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly InviteSummary[]>;

  withToken(hash: TokenHash, now: Date): Promise<InvitePreview | null>;
}
