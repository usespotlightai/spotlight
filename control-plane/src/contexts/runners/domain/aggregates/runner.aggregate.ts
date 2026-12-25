import { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import { RunnerEnded } from '@runners/domain/events/runner-ended.event';
import { RunnerAlreadyClaimedError } from '@runners/domain/exceptions/runner-already-claimed.error';
import { RunnerEndedError } from '@runners/domain/exceptions/runner-ended.error';
import {
  RUNNER_LIFECYCLE,
  type RunnerStatus,
} from '@runners/domain/lifecycles/runner.lifecycle';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { InstalledHarness } from '@runners/domain/value-objects/installed-harness.vo';
import type { RunnerEnding } from '@runners/domain/value-objects/runner-ending';
import type { RunnerLabels } from '@runners/domain/value-objects/runner-labels.vo';
import type {
  RunnerWork,
  RunnerWorkKind,
} from '@runners/domain/value-objects/runner-work.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { RunningImage } from '@shared-kernel/domain/value-objects/running-image.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type RunnerClaims = 'reserved' | 'nothing';

const HEARTBEAT_TIMEOUT_MS: Readonly<Record<RunnerWorkKind, number>> = {
  run: 3 * 60_000,
  check: 12 * 60_000,
  diff: 12 * 60_000,
};

const MAX_HEARTBEAT_TIMEOUT_MS = Math.max(
  ...Object.values(HEARTBEAT_TIMEOUT_MS),
);

const ENDED_RETENTION_MS = 24 * 60 * 60_000;

// A day, as an ended runner (ENDED_RETENTION_MS) and a silent host (HOST_RETENTION_MS) count for a day too: the list of models treats all three alike.
const SILENT_FOR_MS = 24 * 60 * 60_000;

const RECORDS_AFTER_ENDING_MS = 2 * 60_000;

export interface ClaimedWork {
  readonly work: RunnerWork;
  readonly at: Date;
}

export type RunnerStage = StateOf<
  RunnerStatus,
  {
    waiting: object;
    working: { claimed: ClaimedWork };
    ended: { at: Date; claimed: ClaimedWork | null };
  }
>;

const claimedIn = (stage: RunnerStage): ClaimedWork | null =>
  stage.kind === 'waiting' ? null : stage.claimed;

interface State {
  readonly id: RunnerId;
  readonly workspaceId: WorkspaceId;
  readonly source: CredentialSource;
  // The runner came in through the platform pool that Spotlight adds to each workspace.
  readonly platform: boolean;
  readonly hostId: HostId | null;
  readonly enters: SandboxId | null;
  readonly labels: RunnerLabels;
  readonly tokenHash: TokenHash;
  readonly egressTokenHash: TokenHash | null;
  readonly proxyCredentialHash: TokenHash | null;
  readonly installed: readonly InstalledHarness[];
  readonly running: RunningImage | null;
  readonly stage: RunnerStage;
  readonly claimBy: Date;
  readonly startedAt: Date;
  readonly lastHeartbeatAt: Date | null;
  // When Spotlight last refused the egress that this runner came through, before the runner claimed its work.
  readonly egressRefusedAt: Date | null;
  readonly version: number;
}

export class Runner extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDiscarded: boolean,
  ) {
    super();
  }

  static start(input: {
    id: RunnerId;
    through: RunnerPool | RunnerTrust;
    host: HostId | null;
    enters: SandboxId | null;
    tokenHash: TokenHash;
    egressTokenHash: TokenHash | null;
    proxyCredentialHash: TokenHash | null;
    installed: readonly InstalledHarness[];
    running: RunningImage | null;
    at: Date;
    claimBy: Date;
  }): Runner {
    const { through } = input;

    if (through.isDeleted) {
      throw new InconsistentStateError(
        'runner',
        'was started through a pool or trust that is gone',
      );
    }

    const usesEgress = through instanceof RunnerPool && through.egress !== null;

    if (usesEgress !== (input.proxyCredentialHash !== null)) {
      throw new InconsistentStateError(
        'runner',
        'was given a proxy credential that does not match the egress of its pool',
      );
    }

    if (input.enters !== null && input.host === null) {
      throw new InconsistentStateError(
        'runner',
        'enters a sandbox but has no host',
      );
    }

    if (input.claimBy.getTime() <= input.at.getTime()) {
      throw new InconsistentStateError(
        'runner',
        'was given no time to claim its work',
      );
    }

    return new Runner(
      {
        id: input.id,
        workspaceId: through.workspaceId,
        source: CredentialSource.ofId(through.id),
        platform: through instanceof RunnerPool && through.isPlatform,
        hostId: input.host,
        enters: input.enters,
        labels: through.labels,
        tokenHash: input.tokenHash,
        egressTokenHash: input.egressTokenHash,
        proxyCredentialHash: input.proxyCredentialHash,
        installed: [...input.installed],
        running: input.running,
        stage: { kind: 'waiting' },
        claimBy: input.claimBy,
        startedAt: input.at,
        lastHeartbeatAt: null,
        egressRefusedAt: null,
        version: 0,
      },
      false,
    );
  }

  static rehydrate(state: State): Runner {
    if (!Number.isInteger(state.version) || state.version < 0) {
      throw new InconsistentStateError(
        'runner',
        `has an impossible version (${state.version})`,
      );
    }

    const { stage } = state;
    const endedAt = stage.kind === 'ended' ? stage.at : null;
    const claimedAt = claimedIn(stage)?.at ?? null;

    if (endedAt && endedAt < state.startedAt) {
      throw new InconsistentStateError('runner', 'ended before it started');
    }

    if (claimedAt && claimedAt < state.startedAt) {
      throw new InconsistentStateError(
        'runner',
        'claimed work before it started',
      );
    }

    if (endedAt && claimedAt && endedAt < claimedAt) {
      throw new InconsistentStateError(
        'runner',
        'ended before it claimed work',
      );
    }

    if (state.platform && state.source.kind !== 'pool') {
      throw new InconsistentStateError(
        'runner',
        'came in through the platform pool, yet through a trust',
      );
    }

    return new Runner({ ...state, installed: [...state.installed] }, false);
  }

  get id(): RunnerId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get source(): CredentialSource {
    return this.state.source;
  }

  get isPlatform(): boolean {
    return this.state.platform;
  }

  get hostId(): HostId | null {
    return this.state.hostId;
  }

  get enters(): SandboxId | null {
    return this.state.enters;
  }

  get labels(): RunnerLabels {
    return this.state.labels;
  }

  get tokenHash(): TokenHash {
    return this.state.tokenHash;
  }

  get egressTokenHash(): TokenHash | null {
    return this.state.egressTokenHash;
  }

  get proxyCredentialHash(): TokenHash | null {
    return this.state.proxyCredentialHash;
  }

  get installed(): readonly InstalledHarness[] {
    return this.state.installed;
  }

  get running(): RunningImage | null {
    return this.state.running;
  }

  get stage(): RunnerStage {
    return this.state.stage;
  }

  get work(): RunnerWork | null {
    return this.claimed?.work ?? null;
  }

  get claimBy(): Date {
    return this.state.claimBy;
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get claimedAt(): Date | null {
    return this.claimed?.at ?? null;
  }

  get lastHeartbeatAt(): Date | null {
    return this.state.lastHeartbeatAt;
  }

  get egressRefusedAt(): Date | null {
    return this.state.egressRefusedAt;
  }

  get egressWasRefused(): boolean {
    return this.state.egressRefusedAt !== null;
  }

  get endedAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'ended' ? stage.at : null;
  }

  get version(): number {
    return this.state.version;
  }

  get hasEnded(): boolean {
    return this.state.stage.kind === 'ended';
  }

  get status(): RunnerStatus {
    return this.state.stage.kind;
  }

  private get claimed(): ClaimedWork | null {
    return claimedIn(this.state.stage);
  }

  get harnesses(): readonly HarnessId[] {
    return this.state.installed.map((each) => each.id);
  }

  get offer(): RunnerOffer {
    return RunnerOffer.of(this.state.labels.values).runningIn(
      this.state.running,
    );
  }

  isAlive(now: Date): boolean {
    return !this.hasEnded && now.getTime() < this.leaseExpiresAt.getTime();
  }

  isSilentAt(now: Date): boolean {
    return (
      !this.hasEnded &&
      !this.isAlive(now) &&
      this.lastHeardAt <= Runner.silentBefore(now)
    );
  }

  private get lastHeardAt(): Date {
    return this.state.lastHeartbeatAt ?? this.claimedAt ?? this.startedAt;
  }

  private get leaseExpiresAt(): Date {
    const { work } = this;
    const { lastHeartbeatAt, claimBy } = this.state;

    return work !== null && lastHeartbeatAt
      ? new Date(lastHeartbeatAt.getTime() + HEARTBEAT_TIMEOUT_MS[work.kind])
      : claimBy;
  }

  static heartbeatTimedOutBefore(now: Date): Date {
    return new Date(now.getTime() - MAX_HEARTBEAT_TIMEOUT_MS);
  }

  // A runner that Spotlight last heard from before this was lost, however late its server or its laptop comes back.
  static silentBefore(now: Date): Date {
    return new Date(now.getTime() - SILENT_FOR_MS);
  }

  static endedRetentionSince(now: Date): Date {
    return new Date(now.getTime() - ENDED_RETENTION_MS);
  }

  authenticateEgressToken(now: Date): RunnerWork | null {
    return this.state.egressTokenHash !== null && this.isAlive(now)
      ? this.work
      : null;
  }

  workForConnectionRecords(now: Date): RunnerWork | null {
    const { endedAt, work } = this;
    const recordsStill =
      this.isAlive(now) ||
      (endedAt !== null &&
        now.getTime() <= endedAt.getTime() + RECORDS_AFTER_ENDING_MS);

    return recordsStill ? work : null;
  }

  isOpenClaimAt(now: Date): boolean {
    return (
      this.state.hostId !== null &&
      this.state.enters === null &&
      this.work === null &&
      this.isAlive(now)
    );
  }

  waitsInOneOf(sandboxes: readonly SandboxId[]): boolean {
    const { enters } = this.state;
    const { work } = this;

    return (
      work === null &&
      enters !== null &&
      sandboxes.some((each) => each.equals(enters))
    );
  }

  claimsAt(now: Date): RunnerClaims {
    return this.work === null && this.isAlive(now) ? 'reserved' : 'nothing';
  }

  // A runner that goes through an egress reaches Spotlight only once Spotlight authorizes that egress. The refusal is kept so that a provision that expires can say why.
  egressRefused(at: Date): Runner {
    if (
      this.isDiscarded ||
      this.state.proxyCredentialHash === null ||
      this.state.egressRefusedAt !== null ||
      this.work !== null ||
      !this.isAlive(at)
    ) {
      return this;
    }

    return this.with({ egressRefusedAt: at });
  }

  register(installed: readonly InstalledHarness[], at: Date): Runner {
    this.assertNotEnded();

    return this.with({ installed: [...installed], lastHeartbeatAt: at });
  }

  heartbeat(at: Date): Runner {
    this.assertNotEnded();

    return this.with({ lastHeartbeatAt: at });
  }

  claim(work: RunnerWork, at: Date): Runner {
    if (this.isDiscarded) {
      throw new RunnerEndedError(this.state.id.value);
    }

    const kind = RUNNER_LIFECYCLE.next('claim', this.status, () =>
      this.work === null
        ? new RunnerEndedError(this.state.id.value)
        : new RunnerAlreadyClaimedError(this.state.id.value),
    );

    if (!this.isAlive(at)) {
      throw new RunnerEndedError(this.state.id.value);
    }

    return this.with({
      stage: { kind, claimed: { work, at } },
      lastHeartbeatAt: at,
    });
  }

  ended(at: Date): Runner {
    const { stage } = this.state;

    if (this.isDiscarded || stage.kind === 'ended') {
      return this;
    }

    const end = this.endAt(at);
    const ended = this.with({
      stage: {
        kind: RUNNER_LIFECYCLE.next('end', stage.kind),
        at: end,
        claimed: this.claimed,
      },
    });

    ended.recordEnded(end, this.isAlive(at) ? 'finished' : 'lost');

    return ended;
  }

  release(at: Date): Runner {
    if (this.isDiscarded) {
      return this;
    }

    if (this.work !== null) {
      return this.ended(at);
    }

    const discarded = new Runner(this.state, true);
    discarded.inheritEvents(this);

    if (!this.hasEnded) {
      discarded.recordEnded(this.endAt(at), 'released');
    }

    return discarded;
  }

  reservationDropped(at: Date): Runner {
    return this.work === null ? this.release(at) : this;
  }

  // A runner that stopped sending heartbeats, or never claimed in time, ended when Spotlight last heard from it. Its work or its reservation can end much later, on another runner.
  private endAt(at: Date): Date {
    if (this.isAlive(at)) {
      return at;
    }

    const { lastHeardAt } = this;

    return lastHeardAt.getTime() < at.getTime() ? lastHeardAt : at;
  }

  // The event says how long the runner ran, for which work, and through which pool or trust.
  private recordEnded(at: Date, ending: RunnerEnding): void {
    const { id, workspaceId, source, platform, startedAt } = this.state;
    const { work, claimedAt } = this;

    this.record(
      new RunnerEnded(
        id,
        workspaceId,
        source,
        platform,
        work,
        startedAt,
        claimedAt,
        at,
        ending,
      ),
    );
  }

  private assertNotEnded(): void {
    if (this.isDiscarded || RUNNER_LIFECYCLE.isTerminal(this.status)) {
      throw new RunnerEndedError(this.state.id.value);
    }
  }

  private with(part: Partial<State>): Runner {
    const next = new Runner({ ...this.state, ...part }, this.isDiscarded);

    next.inheritEvents(this);

    return next;
  }
}
