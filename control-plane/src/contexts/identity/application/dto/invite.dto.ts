import type { PersonRef } from '@identity/application/read-models/person-ref';
import type { TeamRef } from '@identity/application/read-models/team-ref';
import type {
  InviteStatus,
  WaitingInviteStatus,
} from '@identity/domain/lifecycles/workspace-invite.lifecycle';
import type { InvitableRoleName } from '@identity/domain/value-objects/invite-spec.vo';

export type InviteOutcome =
  | 'invited'
  | 'resent'
  | 'already-a-member'
  | 'not-sent';

export interface InviteOutcomeDto {
  readonly email: string;
  readonly outcome: InviteOutcome;
}

export interface WorkspaceInviteDto {
  readonly id: string;
  readonly email: string;
  readonly role: InvitableRoleName;
  readonly teams: readonly TeamRef[];
  readonly invitedBy: PersonRef | null;
  readonly invitedAt: string;
  readonly expiresAt: string;
  readonly status: WaitingInviteStatus;
}

export interface InvitePreviewDto {
  readonly email: string;
  readonly workspaceName: string;
  readonly invitedBy: string | null;
  readonly role: InvitableRoleName;
  readonly teamNames: readonly string[];
  readonly status: InviteStatus;
}

export interface JoinedWorkspaceDto {
  readonly workspaceSlug: string;
}
