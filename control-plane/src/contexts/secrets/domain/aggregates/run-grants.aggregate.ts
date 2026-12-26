import { RecipientPinnedError } from '@secrets/domain/exceptions/recipient-pinned.error';
import { RunGrantsEndedError } from '@secrets/domain/exceptions/run-grants-ended.error';
import { RunLeaseOverError } from '@secrets/domain/exceptions/run-lease-over.error';
import {
  RUN_GRANTS_LIFECYCLE,
  type RunGrantsStatus,
} from '@secrets/domain/lifecycles/run-grants.lifecycle';
import type { Recipient } from '@secrets/domain/value-objects/recipient.vo';
import { RunLease } from '@secrets/domain/value-objects/run-lease.vo';
import type { SecretFetcher } from '@secrets/domain/value-objects/secret-fetcher.vo';
import type { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const RETENTION_MS = 7 * 24 * 60 * 60_000;

export type RunGrantsStage = StateOf<
  RunGrantsStatus,
  {
    active: {
      readonly grants: readonly SecretGrant[];
      readonly fetcher: SecretFetcher | null;
    };
    'lease-lost': object;
    ended: {
      readonly at: Date;
      readonly leaseLost: boolean;
      readonly fetcher: SecretFetcher | null;
    };
  }
>;

type ActiveStage = Extract<RunGrantsStage, { kind: 'active' }>;

interface Props {
  readonly lease: RunLease;
  readonly workspaceId: WorkspaceId;
  readonly stage: RunGrantsStage;
  readonly version: number;
}

interface State extends Props {
  readonly stored: boolean;
}

export class RunGrants extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDiscarded = false,
  ) {
    super();
  }

  static start(lease: RunLease, workspaceId: WorkspaceId): RunGrants {
    return new RunGrants({
      lease,
      workspaceId,
      stage: { kind: 'active', grants: [], fetcher: null },
      version: 0,
      stored: false,
    });
  }

  static rehydrate(record: Props): RunGrants {
    if (!Number.isInteger(record.version) || record.version < 0) {
      throw new InconsistentStateError(
        'run grants',
        `has an impossible version (${record.version})`,
      );
    }

    return new RunGrants({
      ...record,
      stage:
        record.stage.kind === 'active'
          ? { ...record.stage, grants: [...record.stage.grants] }
          : record.stage,
      stored: true,
    });
  }

  static retentionCutoff(now: Date): Date {
    return new Date(now.getTime() - RETENTION_MS);
  }

  grant(lease: RunLease, grants: readonly SecretGrant[]): RunGrants {
    const { current, active } = this.atLease(lease);
    const fresh: SecretGrant[] = [];

    for (const grant of grants) {
      current.guardOwn(grant);

      if (
        !current.includes(grant) &&
        !fresh.some((each) => each.equals(grant))
      ) {
        fresh.push(grant);
      }
    }

    return fresh.length === 0
      ? current
      : current.with({
          stage: { ...active, grants: [...active.grants, ...fresh] },
        });
  }

  allows(lease: RunLease, grant: SecretGrant): boolean {
    return (
      this.isActiveFor(lease) &&
      grant.workspaceId.equals(this.workspaceId) &&
      this.includes(grant)
    );
  }

  recordFetch(lease: RunLease, fetcher: SecretFetcher): RunGrants {
    const { current, active } = this.atLease(lease);
    const pinned = active.fetcher;

    if (pinned && !fetcher.matches(pinned)) {
      throw new RecipientPinnedError(this.runId.value, lease.attempt);
    }

    return pinned?.equals(fetcher)
      ? current
      : current.with({ stage: { ...active, fetcher } });
  }

  // The run waits for another runner on the same attempt, so whoever fetches next is pinned afresh.
  handBack(lease: RunLease): RunGrants {
    this.guardRun(lease);

    const { stage } = this.state;

    return stage.kind === 'active' &&
      stage.fetcher !== null &&
      lease.equals(this.state.lease)
      ? this.with({ stage: { ...stage, fetcher: null } })
      : this;
  }

  loseLease(lease: RunLease): RunGrants {
    this.guardRun(lease);

    if (
      !RUN_GRANTS_LIFECYCLE.can('loseLease', this.status) ||
      lease.precedes(this.state.lease) ||
      (lease.equals(this.state.lease) && this.status === 'lease-lost')
    ) {
      return this;
    }

    return this.with({
      lease,
      stage: { kind: RUN_GRANTS_LIFECYCLE.next('loseLease', this.status) },
    });
  }

  end(now: Date): RunGrants {
    const { stage } = this.state;

    return stage.kind === 'ended'
      ? this
      : this.with({
          stage: {
            kind: RUN_GRANTS_LIFECYCLE.next('end', stage.kind),
            at: now,
            leaseLost: stage.kind === 'lease-lost',
            fetcher: stage.kind === 'active' ? stage.fetcher : null,
          },
        });
  }

  isPastRetention(now: Date): boolean {
    const endedAt = this.endedAt;

    return (
      endedAt !== null && now.getTime() >= endedAt.getTime() + RETENTION_MS
    );
  }

  purge(now: Date): RunGrants {
    if (!this.isPastRetention(now)) {
      throw new InconsistentStateError(
        'run grants',
        'is retained for a week after its run ends before it is purged',
      );
    }

    return this.discarded();
  }

  delete(): RunGrants {
    return this.discarded();
  }

  get runId(): RunId {
    return this.state.lease.runId;
  }

  get lease(): RunLease {
    return this.state.lease;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get stage(): RunGrantsStage {
    return this.state.stage;
  }

  get grants(): readonly SecretGrant[] {
    const { stage } = this.state;

    return stage.kind === 'active' ? [...stage.grants] : [];
  }

  get fetcher(): SecretFetcher | null {
    const { stage } = this.state;

    return stage.kind === 'lease-lost' ? null : stage.fetcher;
  }

  get recipient(): Recipient | null {
    return this.fetcher?.recipient ?? null;
  }

  get isLeaseLost(): boolean {
    const { stage } = this.state;

    return stage.kind === 'ended'
      ? stage.leaseLost
      : stage.kind === 'lease-lost';
  }

  get endedAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'ended' ? stage.at : null;
  }

  get status(): RunGrantsStatus {
    return this.state.stage.kind;
  }

  get isEnded(): boolean {
    return this.state.stage.kind === 'ended';
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return !this.state.stored;
  }

  private atLease(lease: RunLease): {
    readonly current: RunGrants;
    readonly active: ActiveStage;
  } {
    this.guardRun(lease);

    const kind = RUN_GRANTS_LIFECYCLE.next(
      'holdLease',
      this.status,
      () => new RunGrantsEndedError(this.runId.value),
    );

    if (
      lease.precedes(this.state.lease) ||
      (lease.equals(this.state.lease) && this.status === 'lease-lost')
    ) {
      throw new RunLeaseOverError(this.runId.value, lease.attempt);
    }

    const { stage } = this.state;

    if (lease.equals(this.state.lease) && stage.kind === 'active') {
      return { current: this, active: stage };
    }

    const active: ActiveStage = { kind, grants: [], fetcher: null };

    return { current: this.with({ lease, stage: active }), active };
  }

  private isActiveFor(lease: RunLease): boolean {
    return this.status === 'active' && lease.equals(this.state.lease);
  }

  private includes(grant: SecretGrant): boolean {
    return this.grants.some((each) => each.equals(grant));
  }

  private guardRun(lease: RunLease): void {
    if (!lease.isOfRun(this.runId)) {
      throw new InconsistentStateError(
        'run grants',
        'was handed a lease of another run',
      );
    }
  }

  private guardOwn(grant: SecretGrant): void {
    if (
      !grant.runId.equals(this.runId) ||
      !grant.workspaceId.equals(this.workspaceId)
    ) {
      throw new InconsistentStateError(
        'run grants',
        'was handed a grant to another run or workspace',
      );
    }
  }

  private discarded(): RunGrants {
    const discarded = new RunGrants(this.state, true);

    discarded.inheritEvents(this);

    return discarded;
  }

  private with(change: Partial<State>): RunGrants {
    const next = new RunGrants({ ...this.state, ...change });

    next.inheritEvents(this);

    return next;
  }
}
