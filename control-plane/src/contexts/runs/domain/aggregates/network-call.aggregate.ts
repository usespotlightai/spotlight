import { NetworkCallQueued } from '@runs/domain/events/network-call-queued.event';
import { CallSecretsExpiredError } from '@runs/domain/exceptions/call-secrets-expired.error';
import { CallSecretsRedeemedError } from '@runs/domain/exceptions/call-secrets-redeemed.error';
import { InvalidNetworkCallTransitionError } from '@runs/domain/exceptions/invalid-network-call-transition.error';
import { InvalidNetworkCallError } from '@runs/domain/exceptions/invalid-network-call.error';
import { NotThisHostsCallError } from '@runs/domain/exceptions/not-this-hosts-call.error';
import { WrongCallSecretsTokenError } from '@runs/domain/exceptions/wrong-call-secrets-token.error';
import {
  NETWORK_CALL_LIFECYCLE,
  type NetworkCallState,
} from '@runs/domain/lifecycles/network-call.lifecycle';
import { CallSecretsClaim } from '@runs/domain/value-objects/call-secrets-claim.vo';
import type { CallingHost } from '@runs/domain/value-objects/calling-host.vo';
import type { NetworkCallId } from '@runs/domain/value-objects/network-call-id.vo';
import type { NetworkRequest } from '@runs/domain/value-objects/network-request.vo';
import type { NetworkResponse } from '@runs/domain/value-objects/network-response.vo';
import { MOST_ADDRESS_CHARACTERS } from '@shared-kernel/domain/address-without-password';
import { distinct } from '@shared-kernel/domain/distinct';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type NetworkCallProgress = StateOf<
  NetworkCallState,
  {
    waiting: object;
    claimed: { by: CallingHost; at: Date };
    answered: {
      by: CallingHost;
      claimedAt: Date;
      at: Date;
      response: NetworkResponse;
    };
    expired: { at: Date; claimed: boolean };
    cancelled: { at: Date; claimed: boolean };
  }
>;

interface State {
  readonly id: NetworkCallId;
  readonly workspaceId: WorkspaceId;
  readonly request: NetworkRequest;
  readonly secrets: readonly SecretName[];
  readonly placement: RunnerPlacement;
  readonly secretsClaim: CallSecretsClaim | null;
  readonly queuedAt: Date;
  readonly expiresAt: Date;
  readonly progress: NetworkCallProgress;
  readonly version: number;
}

const RETENTION_MS = 7 * 24 * 60 * 60_000;

const LEAST_TIMEOUT_MS = 1_000;

const cancelledMessage = (id: string): string =>
  `Network call ${id} was cancelled. Its caller stopped waiting for it.`;

const answerRefusal = (id: string, state: NetworkCallState): string => {
  switch (state) {
    case 'answered':
      return `Network call ${id} was already answered.`;
    case 'expired':
      return `Network call ${id} expired before it was answered.`;
    case 'cancelled':
      return cancelledMessage(id);
    case 'waiting':
    case 'claimed':
      return `Network call ${id} is not claimed by a host yet.`;
  }
};

export type NetworkCallView =
  | { readonly kind: 'answered'; readonly response: NetworkResponse }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'expired'; readonly claimed: boolean };

export class NetworkCall extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDiscarded = false,
  ) {
    super();
  }

  static queue(input: {
    id: NetworkCallId;
    workspaceId: WorkspaceId;
    request: NetworkRequest;
    secrets?: readonly SecretName[];
    placement: RunnerPlacement;
    expiresAt: Date;
    now: Date;
  }): NetworkCall {
    if (input.expiresAt.getTime() <= input.now.getTime()) {
      throw new InvalidNetworkCallError(
        'must give a host time to send it before it expires',
      );
    }

    if (input.placement.image || !input.placement.workingCopies.isAny) {
      throw new InvalidNetworkCallError('must name its hosts by labels only');
    }

    // Only here, so that a call that was stored before the limit can still be sent, and be removed.
    if (input.request.url.length > MOST_ADDRESS_CHARACTERS) {
      throw new InvalidNetworkCallError(
        `address, once encoded, can have at most ${MOST_ADDRESS_CHARACTERS} characters`,
      );
    }

    const queued = new NetworkCall({
      id: input.id,
      workspaceId: input.workspaceId,
      request: input.request,
      secrets: distinct(input.secrets ?? []),
      placement: input.placement,
      secretsClaim: null,
      queuedAt: input.now,
      expiresAt: input.expiresAt,
      progress: { kind: 'waiting' },
      version: 0,
    });
    queued.record(new NetworkCallQueued(input.id, input.workspaceId));

    return queued;
  }

  static rehydrate(state: State): NetworkCall {
    if (!Number.isInteger(state.version) || state.version < 0) {
      throw new InconsistentStateError(
        'network call',
        `has an impossible version (${state.version})`,
      );
    }

    if (
      NETWORK_CALL_LIFECYCLE.isTerminal(state.progress.kind) &&
      !state.request.isSpent
    ) {
      throw new InconsistentStateError(
        'network call',
        'still has what it sent after it completed',
      );
    }

    if (
      state.secretsClaim &&
      (state.progress.kind === 'waiting' || state.secrets.length === 0)
    ) {
      throw new InconsistentStateError(
        'network call',
        'has a token to redeem secrets that no host claimed',
      );
    }

    if (state.expiresAt < state.queuedAt) {
      throw new InconsistentStateError(
        'network call',
        'expires before it was queued',
      );
    }

    return new NetworkCall(state);
  }

  get id(): NetworkCallId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get request(): NetworkRequest {
    return this.state.request;
  }

  get secrets(): readonly SecretName[] {
    return this.state.secrets;
  }

  get placement(): RunnerPlacement {
    return this.state.placement;
  }

  get secretsClaim(): CallSecretsClaim | null {
    return this.state.secretsClaim;
  }

  get namesSecrets(): boolean {
    return this.state.secrets.length > 0;
  }

  get queuedAt(): Date {
    return this.state.queuedAt;
  }

  get expiresAt(): Date {
    return this.state.expiresAt;
  }

  get progress(): NetworkCallProgress {
    return this.state.progress;
  }

  get version(): number {
    return this.state.version;
  }

  get response(): NetworkResponse | null {
    return this.state.progress.kind === 'answered'
      ? this.state.progress.response
      : null;
  }

  timeoutAt(now: Date): number {
    return Math.max(
      LEAST_TIMEOUT_MS,
      Math.min(
        this.state.request.timeoutMs,
        this.state.expiresAt.getTime() - now.getTime(),
      ),
    );
  }

  viewAt(now: Date): NetworkCallView {
    const { progress } = this.state;

    if (progress.kind === 'answered') {
      return { kind: 'answered', response: progress.response };
    }

    const state = this.stateAt(now);

    if (state === 'waiting' || state === 'claimed') {
      return { kind: 'waiting' };
    }

    return {
      kind: 'expired',
      claimed:
        progress.kind === 'claimed' ||
        ((progress.kind === 'expired' || progress.kind === 'cancelled') &&
          progress.claimed),
    };
  }

  stateAt(now: Date): NetworkCallState {
    const { kind } = this.state.progress;

    return NETWORK_CALL_LIFECYCLE.can('expire', kind) && this.isExpiredAt(now)
      ? NETWORK_CALL_LIFECYCLE.next('expire', kind)
      : kind;
  }

  get isCompleted(): boolean {
    return this.completedAt !== null;
  }

  get completedAt(): Date | null {
    const { progress } = this.state;

    return progress.kind === 'waiting' || progress.kind === 'claimed'
      ? null
      : progress.at;
  }

  static retentionCutoff(now: Date): Date {
    return new Date(now.getTime() - RETENTION_MS);
  }

  isPastRetention(now: Date): boolean {
    const completedAt = this.completedAt;

    return (
      completedAt !== null &&
      now.getTime() >= completedAt.getTime() + RETENTION_MS
    );
  }

  purge(now: Date): NetworkCall {
    if (!this.isPastRetention(now)) {
      throw new InvalidNetworkCallTransitionError(
        `Network call ${this.state.id.value} is stored for a week after it completes.`,
      );
    }

    const purged = new NetworkCall(this.state, true);
    purged.inheritEvents(this);

    return purged;
  }

  belongsTo(workspaceId: WorkspaceId): boolean {
    return this.state.workspaceId.equals(workspaceId);
  }

  claimedBy(
    host: CallingHost,
    offer: RunnerOffer,
    now: Date,
    secretsToken: TokenHash | null = null,
  ): NetworkCall {
    const id = this.state.id.value;

    const kind = NETWORK_CALL_LIFECYCLE.next(
      'claim',
      this.stateAt(now),
      ({ from }) =>
        new InvalidNetworkCallTransitionError(
          from === 'cancelled'
            ? cancelledMessage(id)
            : `Network call ${id} is ${from}. It cannot be claimed.`,
        ),
    );

    if (!this.state.placement.matches(offer)) {
      throw new InvalidNetworkCallTransitionError(
        `Network call ${id} is for hosts with the label ${this.state.placement.requiredLabels.join(' or ')}.`,
      );
    }

    if (this.namesSecrets && !secretsToken) {
      throw new InvalidNetworkCallError(
        'that names secrets must be claimed with a token to redeem them',
      );
    }

    return this.with({
      progress: { kind, by: host, at: now },
      secretsClaim:
        this.namesSecrets && secretsToken
          ? CallSecretsClaim.issued(secretsToken)
          : null,
    });
  }

  redeemSecrets(
    host: CallingHost,
    tokenHash: TokenHash,
    now: Date,
  ): NetworkCall {
    const { progress, secretsClaim } = this.state;
    const id = this.state.id.value;

    if (!secretsClaim?.isRedeemedBy(tokenHash)) {
      throw new WrongCallSecretsTokenError(id);
    }

    const phase = this.stateAt(now);

    if (phase === 'expired' || phase === 'cancelled') {
      throw new CallSecretsExpiredError(id, phase);
    }

    if (progress.kind !== 'claimed') {
      throw new InvalidNetworkCallTransitionError(
        `Network call ${id} was already answered. Its secrets can no longer be redeemed.`,
      );
    }

    if (!progress.by.equals(host)) {
      throw new NotThisHostsCallError(id);
    }

    if (secretsClaim.isRedeemed) {
      throw new CallSecretsRedeemedError(id);
    }

    return this.with({ secretsClaim: secretsClaim.redeemed(now) });
  }

  recordResponse(
    host: CallingHost,
    response: NetworkResponse,
    now: Date,
  ): NetworkCall {
    const { progress } = this.state;
    const id = this.state.id.value;

    const kind = NETWORK_CALL_LIFECYCLE.next(
      'answer',
      this.stateAt(now),
      ({ from }) =>
        new InvalidNetworkCallTransitionError(answerRefusal(id, from)),
    );

    if (progress.kind !== 'claimed' || !progress.by.equals(host)) {
      throw new NotThisHostsCallError(id);
    }

    return this.with({
      request: this.state.request.spent(),
      progress: {
        kind,
        by: progress.by,
        claimedAt: progress.at,
        at: now,
        response: response.without(this.state.request.confidential),
      },
    });
  }

  expire(now: Date): NetworkCall {
    if (!NETWORK_CALL_LIFECYCLE.can('expire', this.state.progress.kind)) {
      return this;
    }

    if (!this.isExpiredAt(now)) {
      throw new InvalidNetworkCallTransitionError(
        `Network call ${this.state.id.value} cannot expire before its time is up.`,
      );
    }

    return this.with({
      request: this.state.request.spent(),
      progress: {
        kind: NETWORK_CALL_LIFECYCLE.next('expire', this.state.progress.kind),
        at: now,
        claimed: this.state.progress.kind === 'claimed',
      },
    });
  }

  cancel(now: Date): NetworkCall {
    if (!NETWORK_CALL_LIFECYCLE.can('cancel', this.state.progress.kind)) {
      return this;
    }

    return this.with({
      request: this.state.request.spent(),
      progress: {
        kind: NETWORK_CALL_LIFECYCLE.next('cancel', this.state.progress.kind),
        at: now,
        claimed: this.state.progress.kind === 'claimed',
      },
    });
  }

  private isExpiredAt(now: Date): boolean {
    return now.getTime() >= this.state.expiresAt.getTime();
  }

  private with(part: Partial<State>): NetworkCall {
    const next = new NetworkCall({ ...this.state, ...part }, this.isDiscarded);

    next.inheritEvents(this);

    return next;
  }
}
