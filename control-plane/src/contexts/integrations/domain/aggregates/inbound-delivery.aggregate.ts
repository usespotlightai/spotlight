import { InvalidInboundDeliveryTransitionError } from '@integrations/domain/exceptions/invalid-inbound-delivery-transition.error';
import {
  INBOUND_DELIVERY_LIFECYCLE,
  type InboundDeliveryState,
} from '@integrations/domain/lifecycles/inbound-delivery.lifecycle';
import { DELIVERING } from '@integrations/domain/services/delivery-retry';
import type { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import type { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import type { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { deepFrozen } from '@shared-kernel/domain/deep-frozen';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface DeliveryAddressee {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly teamKey: string;
}

/** What tells a delivery from all others: each team has its own. */
export interface DeliveryKey {
  readonly integration: IntegrationKey;
  readonly teamId: TeamId | null;
  readonly id: InboundDeliveryId;
}

/** What is enough to remove a delivery, which can be large, without loading it. */
export interface DeliveryVersion {
  readonly key: DeliveryKey;
  readonly version: number;
}

export interface FinishedDelivery extends DeliveryVersion {
  readonly finishedAt: Date;
}

export type DeliveryHeaders = Readonly<
  Record<string, string | string[] | undefined>
>;

export type InboundDeliveryProgress = StateOf<
  InboundDeliveryState,
  {
    pending: { dueAt: Date; failure: string | null };
    working: { claimedAt: Date; failure: string | null };
    done: { at: Date; failure: string | null };
    failed: { at: Date; failure: string };
  }
>;

interface Received {
  readonly integration: IntegrationKey;
  readonly to: DeliveryAddressee | null;
  readonly id: InboundDeliveryId;
  readonly headers: DeliveryHeaders;
  readonly body: unknown;
  readonly causeFiringId: HookFiringId | null;
}

interface State extends Received {
  readonly receivedAt: Date;
  readonly progress: InboundDeliveryProgress;
  readonly attempts: number;
  readonly version: number;
}

const LEASE_MS = 10 * 60 * 1000;

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export class InboundDelivery {
  private constructor(private readonly state: State) {}

  static receive(input: Received, now: Date): InboundDelivery {
    return new InboundDelivery({
      ...input,
      headers: deepFrozen(structuredClone(input.headers)),
      receivedAt: now,
      progress: { kind: 'pending', dueAt: now, failure: null },
      attempts: 0,
      version: 0,
    });
  }

  static rehydrate(state: State): InboundDelivery {
    if (!Number.isInteger(state.version) || state.version < 1) {
      throw new InconsistentStateError(
        'inbound delivery',
        `has an impossible version (${state.version})`,
      );
    }

    if (!Number.isInteger(state.attempts) || state.attempts < 0) {
      throw new InconsistentStateError(
        'inbound delivery',
        `was attempted ${state.attempts} times`,
      );
    }

    return new InboundDelivery(state);
  }

  static leaseExpiredBefore(now: Date): Date {
    return new Date(now.getTime() - LEASE_MS);
  }

  static retentionCutoff(now: Date): Date {
    return new Date(now.getTime() - RETENTION_MS);
  }

  static isPastRetention({ finishedAt }: FinishedDelivery, now: Date): boolean {
    return finishedAt.getTime() + RETENTION_MS <= now.getTime();
  }

  get integration(): IntegrationKey {
    return this.state.integration;
  }

  get to(): DeliveryAddressee | null {
    return this.state.to;
  }

  get id(): InboundDeliveryId {
    return this.state.id;
  }

  get key(): DeliveryKey {
    const { integration, to, id } = this.state;

    return { integration, teamId: to?.teamId ?? null, id };
  }

  get receivedAs(): string {
    const { integration, to, id } = this.state;

    return `delivery:${integration.value}:${to?.teamId.value ?? ''}:${id.value}`;
  }

  get headers(): DeliveryHeaders {
    return this.state.headers;
  }

  get body(): unknown {
    return this.state.body;
  }

  get causeFiringId(): HookFiringId | null {
    return this.state.causeFiringId;
  }

  get receivedAt(): Date {
    return this.state.receivedAt;
  }

  get progress(): InboundDeliveryProgress {
    return this.state.progress;
  }

  get attempts(): number {
    return this.state.attempts;
  }

  get failure(): string | null {
    return this.state.progress.failure;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get gaveUp(): boolean {
    return this.state.progress.kind === 'failed';
  }

  isClaimableAt(now: Date): boolean {
    const { progress } = this.state;

    if (progress.kind === 'pending') {
      return progress.dueAt.getTime() <= now.getTime();
    }

    return (
      progress.kind === 'working' &&
      progress.claimedAt.getTime() <
        InboundDelivery.leaseExpiredBefore(now).getTime()
    );
  }

  claimed(now: Date): InboundDelivery {
    const { progress } = this.state;
    const kind = INBOUND_DELIVERY_LIFECYCLE.next('claim', progress.kind);

    if (!this.isClaimableAt(now)) {
      throw new InvalidInboundDeliveryTransitionError(
        progress.kind === 'working'
          ? 'is still claimed'
          : `cannot be claimed while ${progress.kind}`,
      );
    }

    return this.with({
      progress: { kind, claimedAt: now, failure: this.failure },
    });
  }

  worked(now: Date): InboundDelivery {
    return this.with({
      progress: {
        kind: INBOUND_DELIVERY_LIFECYCLE.next('complete', this.kind),
        at: now,
        failure: this.failure,
      },
      attempts: this.state.attempts + 1,
    });
  }

  failedWith(failure: DeliveryFailure, now: Date): InboundDelivery {
    const attempts = this.state.attempts + 1;
    const again = failure.transient
      ? DELIVERING.nextAttemptAt(attempts, now)
      : null;

    return this.with({
      progress: again
        ? {
            kind: INBOUND_DELIVERY_LIFECYCLE.next('retry', this.kind),
            dueAt: again,
            failure: failure.reason,
          }
        : {
            kind: INBOUND_DELIVERY_LIFECYCLE.next('fail', this.kind),
            at: now,
            failure: failure.reason,
          },
      attempts,
    });
  }

  // Queues a delivery that Spotlight gave up on again, with all its attempts, once its cause is mended.
  redelivered(now: Date): InboundDelivery {
    return this.with({
      progress: {
        kind: INBOUND_DELIVERY_LIFECYCLE.next('redeliver', this.kind),
        dueAt: now,
        failure: null,
      },
      attempts: 0,
    });
  }

  private get kind(): InboundDeliveryState {
    return this.state.progress.kind;
  }

  private with(part: Partial<State>): InboundDelivery {
    return new InboundDelivery({ ...this.state, ...part });
  }
}
