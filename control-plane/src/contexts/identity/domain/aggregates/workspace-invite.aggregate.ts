import type { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { WorkspaceInviteAccepted } from '@identity/domain/events/workspace-invite-accepted.event';
import { WorkspaceInviteCreated } from '@identity/domain/events/workspace-invite-created.event';
import { WorkspaceInviteRevoked } from '@identity/domain/events/workspace-invite-revoked.event';
import { InviteStoppedError } from '@identity/domain/exceptions/invite-stopped.error';
import { NotYourInviteError } from '@identity/domain/exceptions/not-your-invite.error';
import {
  type InviteStageKind,
  type InviteStatus,
  inviteNotPending,
  WORKSPACE_INVITE_LIFECYCLE,
  isWaiting,
  type WaitingInviteStatus,
} from '@identity/domain/lifecycles/workspace-invite.lifecycle';
import type { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import type { InviteId } from '@identity/domain/value-objects/invite-id.vo';
import type { InviteSpec } from '@identity/domain/value-objects/invite-spec.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const INVITE_LASTS_FOR_DAYS = 14;

const DAY = 24 * 60 * 60 * 1000;

// Whoever takes up an invite is put on the roster a moment later. Longer than this means that it failed, and an admin may invite them again.
const JOINING_TAKES_AT_MOST = 10 * 60 * 1000;

export type InviteOffer =
  | { readonly outcome: 'already-a-member' }
  | {
      readonly outcome: 'invited' | 'resent';
      readonly invite: WorkspaceInvite;
    };

export type InviteStage = StateOf<
  InviteStageKind,
  {
    pending: object;
    accepted: { readonly at: Date; readonly by: UserId | null };
    revoked: { readonly at: Date };
  }
>;

interface State {
  readonly id: InviteId;
  readonly workspaceId: WorkspaceId;
  readonly email: EmailAddress;
  readonly spec: InviteSpec;
  readonly tokenHash: TokenHash;
  readonly invitedBy: UserId | null;
  readonly invitedAt: Date;
  readonly expiresAt: Date;
  readonly stage: InviteStage;
  readonly version: number;
}

export class WorkspaceInvite extends EventRecorder implements State {
  readonly id: InviteId;
  readonly workspaceId: WorkspaceId;
  readonly email: EmailAddress;
  readonly spec: InviteSpec;
  readonly tokenHash: TokenHash;
  readonly invitedBy: UserId | null;
  readonly invitedAt: Date;
  readonly expiresAt: Date;
  readonly stage: InviteStage;
  readonly version: number;

  private constructor(state: State) {
    super();
    this.id = state.id;
    this.workspaceId = state.workspaceId;
    this.email = state.email;
    this.spec = state.spec;
    this.tokenHash = state.tokenHash;
    this.invitedBy = state.invitedBy;
    this.invitedAt = state.invitedAt;
    this.expiresAt = state.expiresAt;
    this.stage = state.stage;
    this.version = state.version;
  }

  static create(input: {
    id: InviteId;
    workspaceId: WorkspaceId;
    email: EmailAddress;
    spec: InviteSpec;
    tokenHash: TokenHash;
    invitedBy: UserId;
    now: Date;
  }): WorkspaceInvite {
    const created = new WorkspaceInvite({
      id: input.id,
      workspaceId: input.workspaceId,
      email: input.email,
      spec: input.spec,
      tokenHash: input.tokenHash,
      invitedBy: input.invitedBy,
      invitedAt: input.now,
      expiresAt: WorkspaceInvite.expiryFrom(input.now),
      stage: { kind: 'pending' },
      version: 0,
    });

    created.record(created.createdEvent(input.invitedBy, false));

    return created;
  }

  static offer(
    existing: WorkspaceInvite | null,
    input: {
      id: InviteId;
      workspace: Workspace;
      email: EmailAddress;
      holder: UserId | null;
      spec: InviteSpec;
      tokenHash: TokenHash;
      invitedBy: UserId;
      now: Date;
    },
  ): InviteOffer {
    if (input.holder && input.workspace.isListed(input.holder)) {
      return { outcome: 'already-a-member' };
    }

    if (existing?.isBringingSomebodyInAt(input.now)) {
      return { outcome: 'already-a-member' };
    }

    if (existing && !existing.ended) {
      return {
        outcome: 'resent',
        invite: existing.resend({
          spec: input.spec,
          tokenHash: input.tokenHash,
          by: input.invitedBy,
          now: input.now,
        }),
      };
    }

    return {
      outcome: 'invited',
      invite: WorkspaceInvite.create({
        id: input.id,
        workspaceId: input.workspace.id,
        email: input.email,
        spec: input.spec,
        tokenHash: input.tokenHash,
        invitedBy: input.invitedBy,
        now: input.now,
      }),
    };
  }

  static statusOf(
    invite: {
      readonly acceptedAt: Date | null;
      readonly revokedAt: Date | null;
      readonly expiresAt: Date;
      readonly senderIsAdmin: boolean;
    },
    now: Date,
  ): InviteStatus {
    if (invite.acceptedAt) {
      return 'accepted';
    }
    if (invite.revokedAt) {
      return 'revoked';
    }

    if (invite.expiresAt <= now) {
      return 'expired';
    }

    return invite.senderIsAdmin ? 'pending' : 'stopped';
  }

  static rehydrate(input: State): WorkspaceInvite {
    if (!Number.isInteger(input.version) || input.version < 0) {
      throw new InconsistentStateError(
        'invite',
        `has an impossible version (${input.version})`,
      );
    }

    return new WorkspaceInvite(input);
  }

  get acceptedAt(): Date | null {
    return this.stage.kind === 'accepted' ? this.stage.at : null;
  }

  get acceptedBy(): UserId | null {
    return this.stage.kind === 'accepted' ? this.stage.by : null;
  }

  get revokedAt(): Date | null {
    return this.stage.kind === 'revoked' ? this.stage.at : null;
  }

  statusAt(now: Date, workspace: Workspace): InviteStatus {
    return WorkspaceInvite.statusOf(
      {
        acceptedAt: this.acceptedAt,
        revokedAt: this.revokedAt,
        expiresAt: this.expiresAt,
        senderIsAdmin: this.isFromAnAdminOf(workspace),
      },
      now,
    );
  }

  waitingStatusAt(now: Date, workspace: Workspace): WaitingInviteStatus {
    const status = this.statusAt(now, workspace);

    if (!isWaiting(status)) {
      throw inviteNotPending(status);
    }

    return status;
  }

  private isFromAnAdminOf(workspace: Workspace): boolean {
    if (!this.workspaceId.equals(workspace.id)) {
      throw new InconsistentStateError(
        'invite',
        'was checked against a workspace it does not belong to',
      );
    }

    return (
      this.invitedBy !== null && workspace.isAdministeredBy(this.invitedBy)
    );
  }

  private isBringingSomebodyInAt(now: Date): boolean {
    return (
      this.acceptedAt !== null &&
      now.getTime() - this.acceptedAt.getTime() < JOINING_TAKES_AT_MOST
    );
  }

  get ended(): boolean {
    return WORKSPACE_INVITE_LIFECYCLE.isTerminal(this.stage.kind);
  }

  resend(input: {
    spec: InviteSpec;
    tokenHash: TokenHash;
    by: UserId;
    now: Date;
  }): WorkspaceInvite {
    const resent = this.with({
      stage: {
        kind: WORKSPACE_INVITE_LIFECYCLE.next('resend', this.stage.kind),
      },
      spec: input.spec,
      tokenHash: input.tokenHash,
      invitedBy: input.by,
      invitedAt: input.now,
      expiresAt: WorkspaceInvite.expiryFrom(input.now),
    });

    resent.record(resent.createdEvent(input.by, true));

    return resent;
  }

  acceptBySomeone(input: {
    who: UserId;
    signedInAs: EmailAddress;
    workspace: Workspace;
    now: Date;
  }): WorkspaceInvite {
    const { who, signedInAs, workspace, now } = input;
    const kind = WORKSPACE_INVITE_LIFECYCLE.next('accept', this.stage.kind);

    const status = this.statusAt(now, workspace);

    if (status === 'expired') {
      throw inviteNotPending('expired');
    }

    if (!this.email.equals(signedInAs)) {
      throw new NotYourInviteError(this.email.value);
    }

    if (status === 'stopped') {
      throw new InviteStoppedError();
    }

    const accepted = this.with({ stage: { kind, at: now, by: who } });

    accepted.record(
      new WorkspaceInviteAccepted(this.id, this.workspaceId, this.spec, who),
    );

    return accepted;
  }

  revoke(by: UserId, now: Date): WorkspaceInvite {
    if (this.stage.kind === 'revoked') {
      return this;
    }

    const revoked = this.with({
      stage: {
        kind: WORKSPACE_INVITE_LIFECYCLE.next('revoke', this.stage.kind),
        at: now,
      },
    });

    revoked.record(
      new WorkspaceInviteRevoked(this.id, this.workspaceId, this.email, by),
    );

    return revoked;
  }

  removedWithWorkspace(deleted: WorkspaceId): WorkspaceInvite {
    if (!this.workspaceId.equals(deleted)) {
      throw new InconsistentStateError(
        'invite',
        'was removed with a workspace it does not belong to',
      );
    }

    return this;
  }

  private createdEvent(by: UserId, resent: boolean): WorkspaceInviteCreated {
    return new WorkspaceInviteCreated(
      this.id,
      this.workspaceId,
      this.email,
      this.spec,
      by,
      resent,
    );
  }

  private with(over: Partial<State>): WorkspaceInvite {
    const next = new WorkspaceInvite({ ...this.state, ...over });

    next.inheritEvents(this);

    return next;
  }

  private get state(): State {
    return {
      id: this.id,
      workspaceId: this.workspaceId,
      email: this.email,
      spec: this.spec,
      tokenHash: this.tokenHash,
      invitedBy: this.invitedBy,
      invitedAt: this.invitedAt,
      expiresAt: this.expiresAt,
      stage: this.stage,
      version: this.version,
    };
  }

  private static expiryFrom(now: Date): Date {
    return new Date(now.getTime() + INVITE_LASTS_FOR_DAYS * DAY);
  }
}
