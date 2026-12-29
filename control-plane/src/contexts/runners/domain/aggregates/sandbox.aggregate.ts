import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { SandboxBecameIdle } from '@runners/domain/events/sandbox-became-idle.event';
import { SandboxDrained } from '@runners/domain/events/sandbox-drained.event';
import { SandboxLost } from '@runners/domain/events/sandbox-lost.event';
import { SandboxRequested } from '@runners/domain/events/sandbox-requested.event';
import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import { UnknownHostError } from '@runners/domain/exceptions/unknown-host.error';
import {
  LIVE_SANDBOX_STATES,
  type LiveSandboxState,
  SANDBOX_LIFECYCLE,
  type SandboxState,
} from '@runners/domain/lifecycles/sandbox.lifecycle';
import {
  BaseBuild,
  BaseBuildReport,
} from '@runners/domain/value-objects/base-build.vo';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { HostId } from '@runners/domain/value-objects/host-id.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import type { SandboxDrainPolicy } from '@runners/domain/value-objects/sandbox-drain-policy.vo';
import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxLease } from '@runners/domain/value-objects/sandbox-lease.vo';
import type { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import type { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { repositoryNameKey } from '@shared-kernel/domain/services/repository-names';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface StatusFacts<S extends SandboxState> {
  readonly state: S;
  readonly placedOnHost: boolean;
  readonly hostOnline: boolean;
  readonly reportedByHost: boolean;
}

interface IdleFacts {
  readonly state: SandboxState;
  readonly idleSince: Date | null;
}

export const LIVE_SANDBOX_STATUSES = ['starting', 'ready', 'draining'] as const;

export type LiveSandboxStatus = (typeof LIVE_SANDBOX_STATUSES)[number];

export type SandboxStatus = LiveSandboxStatus | 'gone';

const START_WINDOW_MS = 60_000;

const BASE_LOST = 'The host lost the sandbox before it reported the build.';

// The host may have finished the base before it went silent.
const BASE_LOST_IN_SILENCE = `${BASE_LOST} The store may already hold this base. Check the store, or choose another name.`;

export const GONE_RETENTION_MS = 24 * 60 * 60_000;

// workingCopies is where the host opens the sandbox's working copy, and the base it opens it from: the store of the
// host's pool or trust when the sandbox started. A later change of the pool or trust leaves an open working copy as it is.
export interface SandboxPlacement {
  readonly hostId: HostId;
  readonly source: CredentialSource;
  readonly tokenHash: TokenHash;
  readonly workingCopies: WorkingCopyStore | null;
}

type OpenPurpose =
  | { readonly warm: WarmPart; readonly retiring: false }
  | { readonly warm: null; readonly retiring: boolean };

export type SandboxStage = StateOf<
  SandboxState,
  {
    open: OpenPurpose & { placement: SandboxPlacement | null };
    draining: { placement: SandboxPlacement };
    gone: {
      at: Date;
      warm: WarmPart | null;
      placement: SandboxPlacement | null;
    };
  }
>;

interface State {
  readonly id: SandboxId;
  readonly workspaceId: WorkspaceId;
  readonly key: SandboxKey | null;
  readonly stage: SandboxStage;
  readonly leases: readonly SandboxLease[];
  readonly idleSince: Date | null;
  // When a sweep first missed the host of this sandbox, for as long as Spotlight does not know that host.
  readonly hostMissedSince: Date | null;
  readonly startedAt: Date;
  readonly base: BaseBuild | null;
  readonly version: number;
}

const warmIn = (stage: SandboxStage): WarmPart | null =>
  stage.kind === 'draining' ? null : stage.warm;

const fetchesEachCheckout = (
  repositories: readonly Repository[],
  warm: WarmPart,
): boolean =>
  repositories.length === warm.checkouts.length &&
  repositories.every((repository) =>
    warm.checkouts.some(
      (checkout) =>
        repositoryNameKey(checkout.path) === repositoryNameKey(repository.name),
    ),
  );

export class Sandbox extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  static startForRun(input: {
    id: SandboxId;
    workspaceId: WorkspaceId;
    key: SandboxKey | null;
    host: RunnerHost;
    tokenHash: TokenHash;
    workingCopies: WorkingCopyStore | null;
    runId: RunId;
    attempt?: number;
    at: Date;
  }): Sandbox {
    Sandbox.assertHostIn(input.host, input.workspaceId);

    return new Sandbox({
      id: input.id,
      workspaceId: input.workspaceId,
      key: input.key,
      stage: {
        kind: 'open',
        warm: null,
        retiring: false,
        placement: {
          hostId: input.host.id,
          source: input.host.source,
          tokenHash: input.tokenHash,
          workingCopies: input.workingCopies,
        },
      },
      leases: [
        SandboxLease.of(LeaseHolder.run(input.runId), input.at, input.attempt),
      ],
      idleSince: null,
      hostMissedSince: null,
      startedAt: input.at,
      base: null,
      version: 0,
    });
  }

  static request(input: {
    id: SandboxId;
    workspaceId: WorkspaceId;
    key: SandboxKey;
    at: Date;
  }): Sandbox {
    return new Sandbox({
      id: input.id,
      workspaceId: input.workspaceId,
      key: input.key,
      stage: { kind: 'open', warm: null, retiring: false, placement: null },
      leases: [],
      idleSince: input.at,
      hostMissedSince: null,
      startedAt: input.at,
      base: null,
      version: 0,
    }).requested();
  }

  static requestWarm(input: {
    id: SandboxId;
    workspaceId: WorkspaceId;
    warm: WarmPart;
    at: Date;
  }): Sandbox {
    return Sandbox.requestedWarm(input, null);
  }

  static orderBase(input: {
    id: SandboxId;
    workspaceId: WorkspaceId;
    warm: WarmPart;
    name: SnapshotName;
    from: SnapshotName | null;
    store: WorkingCopyStoreName;
    requester: CredentialSource;
    repositories: readonly Repository[];
    at: Date;
  }): Sandbox {
    if (!fetchesEachCheckout(input.repositories, input.warm)) {
      throw new InvalidBaseBuildError(
        `Base ${input.name.value} must fetch one repository named for each checkout of its line: ${input.warm.checkouts.map((each) => each.path).join(', ')}.`,
      );
    }

    if (!input.warm.placement.workingCopies.isMetBy(input.store)) {
      throw new InvalidBaseBuildError(
        `Base ${input.name.value} goes to store ${input.store.value}, while the line keeps its working copies in ${input.warm.placement.workingCopies.describe()}.`,
      );
    }

    return Sandbox.requestedWarm(
      input,
      BaseBuild.order({
        name: input.name,
        from: input.from,
        store: input.store,
        requester: input.requester,
        repositories: input.repositories,
        at: input.at,
      }),
    );
  }

  private static requestedWarm(
    input: {
      id: SandboxId;
      workspaceId: WorkspaceId;
      warm: WarmPart;
      at: Date;
    },
    base: BaseBuild | null,
  ): Sandbox {
    return new Sandbox({
      id: input.id,
      workspaceId: input.workspaceId,
      key: null,
      stage: {
        kind: 'open',
        warm: input.warm,
        retiring: false,
        placement: null,
      },
      leases: [],
      idleSince: input.at,
      hostMissedSince: null,
      startedAt: input.at,
      base,
      version: 0,
    }).requested();
  }

  static rehydrate(state: State): Sandbox {
    if (!Number.isInteger(state.version) || state.version < 0) {
      throw new InconsistentStateError(
        'sandbox',
        `has an impossible version (${state.version})`,
      );
    }

    const { stage } = state;
    const occupied = state.leases.some((each) => each.occupies);

    if (stage.placement === null && occupied) {
      throw new InconsistentStateError(
        'sandbox',
        `is ${stage.kind} or held by a run or an archive while no host started it`,
      );
    }

    if (
      state.hostMissedSince !== null &&
      (stage.placement === null || stage.kind === 'gone')
    ) {
      throw new InconsistentStateError(
        'sandbox',
        'misses its host while no host started it, or once it is gone',
      );
    }

    if (occupied === (state.idleSince !== null)) {
      throw new InconsistentStateError(
        'sandbox',
        'is idle while a run or an archive holds it, or holds neither and is not idle',
      );
    }

    const archived = state.leases.flatMap((each) =>
      each.isForArchive ? [each.holder.id] : [],
    );

    if (
      archived.length > 0 &&
      (state.key === null ||
        state.leases.some(
          (each) => each.isForRun && !archived.includes(each.holder.id),
        ))
    ) {
      throw new InconsistentStateError(
        'sandbox',
        'holds an archive while it has no key, or while another run holds it',
      );
    }

    if (
      warmIn(stage) !== null &&
      (state.key !== null || state.leases.length > 0)
    ) {
      throw new InconsistentStateError(
        'sandbox',
        'is warm while it has a key, a lease or drains',
      );
    }

    if (state.base !== null) {
      Sandbox.assertBaseFits(state, state.base);
    }

    if (stage.kind === 'open' && stage.retiring && state.key === null) {
      throw new InconsistentStateError(
        'sandbox',
        'retires while it drains, is gone or has no key',
      );
    }

    return new Sandbox({ ...state, leases: [...state.leases] });
  }

  private static assertBaseFits(state: State, base: BaseBuild) {
    const { stage } = state;
    const warm = warmIn(stage);

    if (state.key !== null || state.leases.some((each) => each.occupies)) {
      throw new InconsistentStateError(
        'sandbox',
        'builds a base while it has a key, a run or an archive',
      );
    }

    if (warm === null && stage.kind === 'open') {
      throw new InconsistentStateError(
        'sandbox',
        'builds a base while it is open and not warm for a line',
      );
    }

    if (warm !== null && !fetchesEachCheckout(base.repositories, warm)) {
      throw new InconsistentStateError(
        'sandbox',
        'builds a base whose repositories are not named for the checkouts of its line',
      );
    }

    if (warm !== null && !warm.placement.workingCopies.isMetBy(base.store)) {
      throw new InconsistentStateError(
        'sandbox',
        `builds a base in store ${base.store.value}, while its line keeps working copies in ${warm.placement.workingCopies.describe()}`,
      );
    }

    if (base.isClaimed !== (stage.placement !== null)) {
      throw new InconsistentStateError(
        'sandbox',
        'builds a base that a host took while it has no host, or has a host that never took it',
      );
    }

    if (
      base.claimedAt !== null &&
      base.claimedAt.getTime() !== state.startedAt.getTime()
    ) {
      throw new InconsistentStateError(
        'sandbox',
        'builds a base that a host took at another time than it started the sandbox',
      );
    }
  }

  private static assertHostIn(host: RunnerHost, workspaceId: WorkspaceId) {
    if (!host.belongsTo(workspaceId)) {
      throw new UnknownHostError(host.id.value);
    }
  }

  static goneBefore(now: Date): Date {
    return new Date(now.getTime() - GONE_RETENTION_MS);
  }

  isExpiredAt(now: Date): boolean {
    const { goneAt } = this;

    return goneAt !== null && goneAt <= Sandbox.goneBefore(now);
  }

  get id(): SandboxId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get key(): SandboxKey | null {
    return this.state.key;
  }

  get placement(): SandboxPlacement | null {
    return this.state.stage.placement;
  }

  get hostId(): HostId | null {
    return this.placement?.hostId ?? null;
  }

  get source(): CredentialSource | null {
    return this.placement?.source ?? null;
  }

  get workingCopies(): WorkingCopyStore | null {
    return this.placement?.workingCopies ?? null;
  }

  get tokenHash(): TokenHash | null {
    return this.placement?.tokenHash ?? null;
  }

  get isPlaced(): boolean {
    return this.placement !== null;
  }

  get isRequested(): boolean {
    return !this.isPlaced && this.isOpen;
  }

  get stage(): SandboxStage {
    return this.state.stage;
  }

  get current(): SandboxState {
    return this.state.stage.kind;
  }

  get leases(): readonly SandboxLease[] {
    return this.state.leases;
  }

  get idleSince(): Date | null {
    return this.state.idleSince;
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get goneAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'gone' ? stage.at : null;
  }

  get version(): number {
    return this.state.version;
  }

  get warm(): WarmPart | null {
    return warmIn(this.state.stage);
  }

  get base(): BaseBuild | null {
    return this.state.base;
  }

  get buildsBase(): boolean {
    return this.state.base !== null;
  }

  baseAt(now: Date): BaseBuild | null {
    const { base } = this.state;

    if (base === null) {
      return null;
    }

    return base.at(now, this.warm?.describeNeeds() ?? '');
  }

  get isRetiring(): boolean {
    const { stage } = this.state;

    return stage.kind === 'open' && stage.retiring;
  }

  get keepsServers(): boolean {
    return this.isOpen && !this.isRetiring;
  }

  get isWarm(): boolean {
    return this.warm !== null && this.isOpen;
  }

  get keptForRuns(): boolean {
    return this.isWarm && !this.buildsBase;
  }

  // A host started it, and lost it before a run took it. One that no host started just grew too old.
  get lostWhileWarm(): boolean {
    return (
      this.warm !== null &&
      this.current === 'gone' &&
      this.isPlaced &&
      !this.buildsBase
    );
  }

  get isOpen(): boolean {
    return this.current === 'open';
  }

  get isLive(): boolean {
    return !SANDBOX_LIFECYCLE.isTerminal(this.current);
  }

  holdsRun(runId: RunId): boolean {
    return this.isHeldBy(LeaseHolder.run(runId));
  }

  holdsArchiveOf(runId: RunId): boolean {
    return this.isHeldBy(LeaseHolder.archive(runId));
  }

  archivedAttemptOf(runId: RunId, now: Date): number | null {
    const holder = LeaseHolder.archive(runId);

    return (
      this.state.leases.find(
        (each) => each.isHeldBy(holder) && !each.expiredAt(now),
      )?.attempt ?? null
    );
  }

  holdsAttached(holder: LeaseHolder): boolean {
    return holder.isAttached && this.isHeldBy(holder);
  }

  liveForwardOf(person: string, port: number, now: Date): LeaseHolder | null {
    return (
      this.state.leases.find(
        (each) => each.holder.forwards(person, port) && !each.expiredAt(now),
      )?.holder ?? null
    );
  }

  holdsAnEditorAt(now: Date): boolean {
    return this.state.leases.some(
      (each) => each.isForEditor && !each.expiredAt(now),
    );
  }

  isAttachedAt(now: Date): boolean {
    return this.state.leases.some(
      (each) => each.isAttached && !each.expiredAt(now),
    );
  }

  get isIdle(): boolean {
    return this.state.idleSince !== null;
  }

  isOn(hostId: HostId): boolean {
    return this.hostId?.equals(hostId) ?? false;
  }

  // A machine that now reports for another workspace keeps its id, but is not the host of this sandbox any more.
  isHostedBy(host: RunnerHost): boolean {
    return this.isOn(host.id) && host.belongsTo(this.state.workspaceId);
  }

  isLiveOn(host: RunnerHost | null, now: Date): boolean {
    return (
      this.isLive &&
      host !== null &&
      this.isHostedBy(host) &&
      host.isOnlineAt(now)
    );
  }

  isReadyOn(host: RunnerHost | null, now: Date): boolean {
    return this.statusOn(host, now) === 'ready';
  }

  statusOn(host: RunnerHost | null, now: Date): SandboxStatus {
    return Sandbox.statusFrom({
      state: this.current,
      placedOnHost: host !== null && this.isOn(host.id),
      hostOnline: host?.isOnlineAt(now) ?? false,
      reportedByHost: host?.reportsSandbox(this.state.id) ?? false,
    });
  }

  static statusFrom(input: StatusFacts<LiveSandboxState>): LiveSandboxStatus;
  static statusFrom(input: StatusFacts<SandboxState>): SandboxStatus;
  static statusFrom(input: StatusFacts<SandboxState>): SandboxStatus {
    if (input.state !== 'open') {
      return input.state;
    }

    return input.placedOnHost && input.hostOnline && input.reportedByHost
      ? 'ready'
      : 'starting';
  }

  static isIdleAndLive<F extends IdleFacts>(
    facts: F,
  ): facts is F & { state: LiveSandboxState; idleSince: Date } {
    return (
      facts.idleSince !== null &&
      (LIVE_SANDBOX_STATES as readonly SandboxState[]).includes(facts.state)
    );
  }

  takesRunOn(host: RunnerHost, now: Date): boolean {
    return this.isReadyOn(host, now) && this.isIdle && !host.isStopping;
  }

  takesFirstRunOn(host: RunnerHost, now: Date): boolean {
    return this.keptForRuns && this.takesRunOn(host, now);
  }

  waitsForFollowUpOn(host: RunnerHost, now: Date): boolean {
    return (
      this.state.key !== null &&
      this.takesRunOn(host, now) &&
      !this.isAttachedAt(now)
    );
  }

  lostItsImageOn(host: RunnerHost, image: RunnerImage): boolean {
    if (!this.isHostedBy(host) || !host.hasOtherDefaultThan(image)) {
      return false;
    }

    return this.warm === null
      ? host.supportedImage(image) === null
      : this.warm.image === null;
  }

  warmFits(offer: RunnerOffer): boolean {
    return (
      this.isRequested &&
      (this.warm?.fits(offer) ?? false) &&
      (this.state.base?.isBuilding ?? true)
    );
  }

  warmFitsOn(host: RunnerHost, offer: RunnerOffer, at: Date): boolean {
    const base = this.baseAt(at);

    return (
      this.warmFits(offer) &&
      !host.isStopping &&
      (base === null || (base.isBuilding && base.isOrderedBy(host.source)))
    );
  }

  // Another run works in it on its host, so that run keeps it. On a host that is offline or unknown it holds nobody back.
  isKeptFrom(runId: RunId, host: RunnerHost | null, now: Date): boolean {
    const holder = LeaseHolder.run(runId);

    return (
      this.isLiveOn(host, now) &&
      this.state.leases.some((each) => each.isForRun && !each.isHeldBy(holder))
    );
  }

  // A run works in it on that host, or an archive of it is being saved there.
  worksOn(host: RunnerHost, now: Date): boolean {
    return this.isHostedBy(host) && this.worksAt(now);
  }

  private worksAt(now: Date): boolean {
    return (
      this.isLive &&
      this.state.leases.some((each) => each.occupies && !each.expiredAt(now))
    );
  }

  keptBy(host: RunnerHost, now: Date): boolean {
    const holdsAnArchive =
      this.isLive &&
      this.state.leases.some(
        (each) => each.isForArchive && !each.expiredAt(now),
      );

    return (
      (this.isOpen || holdsAnArchive) &&
      this.isOn(host.id) &&
      !(host.isStopping && this.isIdle)
    );
  }

  placeOn(
    host: RunnerHost,
    tokenHash: TokenHash,
    workingCopies: WorkingCopyStore | null,
    at: Date,
  ): Sandbox {
    if (this.warm !== null) {
      throw new InconsistentStateError(
        'sandbox',
        'is warm, and starts only on a host that offers its placement',
      );
    }

    return this.placedOn(host, tokenHash, workingCopies, at);
  }

  placeWarmOn(
    host: RunnerHost,
    offer: RunnerOffer,
    tokenHash: TokenHash,
    workingCopies: WorkingCopyStore | null,
    at: Date,
  ): Sandbox {
    if (!this.warmFitsOn(host, offer, at)) {
      throw new InconsistentStateError(
        'sandbox',
        'is not a requested warm sandbox for a placement the host offers, or builds a base for another pool, or the host stops',
      );
    }

    return this.placedOn(host, tokenHash, workingCopies, at);
  }

  private placedOn(
    host: RunnerHost,
    tokenHash: TokenHash,
    workingCopies: WorkingCopyStore | null,
    at: Date,
  ): Sandbox {
    const { stage } = this.state;

    if (stage.kind !== 'open' || stage.placement !== null) {
      throw new InconsistentStateError(
        'sandbox',
        `is ${stage.kind} or on a host already, and cannot start on a host`,
      );
    }

    Sandbox.assertHostIn(host, this.state.workspaceId);

    return this.with({
      stage: {
        ...stage,
        placement: {
          hostId: host.id,
          source: host.source,
          tokenHash,
          workingCopies,
        },
      },
      startedAt: at,
      idleSince: at,
      base: this.state.base?.claimed(at) ?? null,
    });
  }

  holdRunFor(
    run: {
      runId: RunId;
      attempt?: number;
      workspaceId: WorkspaceId;
      key: SandboxKey | null;
    },
    host: RunnerHost,
    at: Date,
  ): Sandbox {
    const ownsTheRun =
      run.key !== null &&
      (this.state.key?.equals(run.key) ?? false) &&
      this.state.workspaceId.equals(run.workspaceId);

    return ownsTheRun && this.takesRunOn(host, at)
      ? this.holdRun(run.runId, at, run.attempt)
      : this;
  }

  adoptFor(
    run: {
      runId: RunId;
      attempt?: number;
      workspaceId: WorkspaceId;
      key: SandboxKey | null;
      line: LineId | null;
      lineFingerprint: string | null;
    },
    host: RunnerHost,
    at: Date,
  ): Sandbox {
    const { stage } = this.state;
    const adopts =
      run.key !== null &&
      run.line !== null &&
      run.lineFingerprint !== null &&
      (this.warm?.isFor(run.line, run.lineFingerprint) ?? false) &&
      this.state.workspaceId.equals(run.workspaceId) &&
      this.takesFirstRunOn(host, at);

    return adopts && stage.kind === 'open'
      ? this.with({ key: run.key, stage: { ...stage, warm: null } }).holdRun(
          run.runId,
          at,
          run.attempt,
        )
      : this;
  }

  holdRun(runId: RunId, at: Date, attempt: number | null = null): Sandbox {
    const holder = LeaseHolder.run(runId);

    if (
      this.state.leases.some(
        (each) => each.isHeldBy(holder) && each.attempt === attempt,
      )
    ) {
      return this;
    }

    const { stage } = this.state;

    if (stage.kind !== 'open' || !this.isPlaced) {
      throw new InconsistentStateError(
        'sandbox',
        `is ${stage.kind} or has no host, and cannot take run ${runId.value}`,
      );
    }

    return this.with({
      leases: [
        ...this.state.leases.filter((each) => !each.isHeldBy(holder)),
        SandboxLease.of(holder, at, attempt),
      ],
      idleSince: null,
      stage: { ...stage, retiring: false },
    });
  }

  // Word that an attempt of a run left can come late, once the next attempt holds this sandbox: it ends no hold of a later attempt.
  releaseRun(runId: RunId, at: Date, attempt: number | null = null): Sandbox {
    const holder = LeaseHolder.run(runId);
    const hold = this.state.leases.find((each) => each.isHeldBy(holder));

    if (!hold || (attempt !== null && hold.isOfLaterAttemptThan(attempt))) {
      return this;
    }

    const leases = this.state.leases.filter((each) => !each.isHeldBy(holder));

    return this.withLeases(leases, at);
  }

  retireRun(runId: RunId, at: Date): Sandbox {
    if (!this.holdsRun(runId)) {
      return this;
    }

    const holder = LeaseHolder.run(runId);
    const leases = this.state.leases.filter((each) => !each.isHeldBy(holder));

    const left = this.releasedTo(leases, at);

    return left.isFreeAt(at) ? left.drain() : this.withLeases(leases, at);
  }

  holdArchiveOf(runId: RunId, attempt: number, at: Date): Sandbox {
    const holder = LeaseHolder.archive(runId);
    const held = this.withoutExpiredLeases(at);
    const ofAnotherAttempt = held.state.leases.some(
      (each) => each.isHeldBy(holder) && each.attempt !== attempt,
    );

    if (
      !held.isLive ||
      held.state.key === null ||
      !held.holdsRun(runId) ||
      ofAnotherAttempt
    ) {
      return this;
    }

    return held.withArchiveLease(holder, attempt, at);
  }

  renewArchiveOf(runId: RunId, attempt: number, at: Date): Sandbox {
    const holder = LeaseHolder.archive(runId);
    const held = this.withoutExpiredLeases(at);

    if (
      !held.isLive ||
      !held.state.leases.some((each) => each.isForArchiveOf(holder, attempt))
    ) {
      return this;
    }

    return held.withArchiveLease(holder, attempt, at);
  }

  releaseArchiveOf(runId: RunId, attempt: number, at: Date): Sandbox {
    const holder = LeaseHolder.archive(runId);

    if (
      !this.state.leases.some((each) => each.isForArchiveOf(holder, attempt))
    ) {
      return this;
    }

    return this.withLeases(
      this.state.leases.filter((each) => !each.isHeldBy(holder)),
      at,
    );
  }

  holdAttached(holder: LeaseHolder, at: Date): Sandbox {
    if (!holder.isAttached) {
      throw new InconsistentStateError(
        'sandbox',
        `cannot give an attached lease to a ${holder.kind}`,
      );
    }

    const { stage } = this.state;

    if (stage.kind !== 'open' || stage.warm !== null) {
      return this;
    }

    return this.with({
      leases: [
        ...this.state.leases.filter((each) => !each.isHeldBy(holder)),
        SandboxLease.of(holder, at),
      ],
    });
  }

  renewAttached(holder: LeaseHolder, at: Date): Sandbox {
    const live = this.state.leases.some(
      (each) => each.isHeldBy(holder) && each.isAttached && !each.expiredAt(at),
    );

    const { stage } = this.state;

    if (!live || stage.kind !== 'open' || stage.warm !== null) {
      return this;
    }

    return this.with({
      leases: this.state.leases.map((each) =>
        each.isHeldBy(holder) ? SandboxLease.of(holder, at) : each,
      ),
    });
  }

  releaseAttached(holder: LeaseHolder, at: Date): Sandbox {
    if (!this.holdsAttached(holder)) {
      return this;
    }

    return this.withLeases(
      this.state.leases.filter((each) => !each.isHeldBy(holder)),
      at,
    );
  }

  retire(at: Date): Sandbox {
    const { stage } = this.state;

    if (
      stage.kind !== 'open' ||
      stage.warm !== null ||
      this.state.key === null
    ) {
      return this;
    }

    const retiring = stage.retiring
      ? this
      : this.with({ stage: { ...stage, retiring: true } });

    return retiring.withoutExpiredLeases(at).retiredWhenFree(at);
  }

  stayOpen(): Sandbox {
    const { stage } = this.state;

    return stage.kind === 'open' && stage.retiring
      ? this.with({ stage: { ...stage, retiring: false } })
      : this;
  }

  withoutExpiredLeases(now: Date): Sandbox {
    const leases = this.state.leases.filter((each) => !each.expiredAt(now));

    return leases.length === this.state.leases.length
      ? this
      : this.withLeases(leases, now);
  }

  static unreportedStartedBefore(now: Date): Date {
    return new Date(now.getTime() - START_WINDOW_MS);
  }

  strandedOn(host: RunnerHost, now: Date): Sandbox {
    if (!this.isLive || !this.isPlaced) {
      return this;
    }

    return this.isLiveOn(host, now)
      ? this.foundOn(host)
      : this.lostWith(BASE_LOST_IN_SILENCE, now);
  }

  // Spotlight does not know the host: a person deleted it, and it may still be there. A run or an archive gets as long for the host to come back as on a host that went silent. Without the pool or trust the host came in through, it cannot come back.
  withoutHost(isSourceKept: boolean, now: Date): Sandbox {
    if (!this.isLive || !this.isPlaced) {
      return this;
    }

    const missedSince = this.state.hostMissedSince ?? now;

    if (
      !isSourceKept ||
      !this.worksAt(now) ||
      missedSince <= RunnerHost.onlineCutoff(now)
    ) {
      return this.lostWith(BASE_LOST, now);
    }

    return this.state.hostMissedSince === null
      ? this.with({ hostMissedSince: missedSince })
      : this;
  }

  foundOn(host: RunnerHost): Sandbox {
    return this.state.hostMissedSince !== null && this.isHostedBy(host)
      ? this.with({ hostMissedSince: null })
      : this;
  }

  get hostMissedSince(): Date | null {
    return this.state.hostMissedSince;
  }

  replacedForRun(): Sandbox {
    return this.isOpen && this.isPlaced ? this.drain() : this;
  }

  droppedBy(hostId: HostId, at: Date): Sandbox {
    return this.isOn(hostId) ? this.lost(at) : this;
  }

  unreportedOn(host: RunnerHost, at: Date): Sandbox {
    const unreported =
      this.isOn(host.id) &&
      !host.reportsSandbox(this.state.id) &&
      this.state.startedAt <= Sandbox.unreportedStartedBefore(at);

    return unreported ? this.lost(at) : this;
  }

  lost(at: Date): Sandbox {
    return this.lostWith(BASE_LOST, at);
  }

  private lostWith(baseError: string, at: Date): Sandbox {
    const { stage } = this.state;

    if (stage.kind === 'gone') {
      return this;
    }

    const base = this.baseAt(at);
    const lost = this.with({
      stage: {
        kind: SANDBOX_LIFECYCLE.next('lose', stage.kind),
        at,
        warm: warmIn(stage),
        placement: stage.placement,
      },
      hostMissedSince: null,
      base: base?.isBuilding
        ? base.ended(BaseBuildReport.failed(baseError, base.timings), at)
        : base,
    });
    lost.record(new SandboxLost(this.state.id, this.state.workspaceId));

    return lost;
  }

  drain(): Sandbox {
    const { stage } = this.state;
    const { placement } = stage;

    if (placement === null) {
      throw new InconsistentStateError(
        'sandbox',
        'has no host to drain it; it can only be lost',
      );
    }

    if (stage.kind !== 'open') {
      return this;
    }

    const drained = this.with({
      stage: { kind: SANDBOX_LIFECYCLE.next('drain', stage.kind), placement },
    });
    drained.record(new SandboxDrained(this.state.id, this.state.workspaceId));

    return drained;
  }

  retireWarm(): Sandbox | 'removed' {
    if (!this.keptForRuns) {
      return this;
    }

    return this.isRequested ? 'removed' : this.drain();
  }

  drainedForQueuedRun(host: RunnerHost, now: Date): Sandbox {
    return this.takesFirstRunOn(host, now) || this.waitsForFollowUpOn(host, now)
      ? this.drain()
      : this;
  }

  // A host that stops on purpose takes down the warm sandboxes that wait on it. They drain as soon as it says so: what it drops afterwards is no loss.
  drainedByStopOf(hostId: HostId): Sandbox {
    return this.keptForRuns && this.isOn(hostId) ? this.drain() : this;
  }

  drainedWhenPlaced(): Sandbox {
    return this.isPlaced ? this.drain() : this;
  }

  drainDue(policy: SandboxDrainPolicy, now: Date): boolean {
    const { idleSince } = this.state;

    if (!this.isOpen || idleSince === null) {
      return false;
    }

    if (this.state.base !== null) {
      return !(this.baseAt(now)?.isBuilding ?? false);
    }

    if (this.warm !== null) {
      return now.getTime() - this.state.startedAt.getTime() >= policy.warmAgeMs;
    }

    const limit =
      this.state.leases.length === 0 ? policy.graceMs : policy.attachedLimitMs;

    return now.getTime() - idleSince.getTime() >= limit;
  }

  drainedWhenDue(policy: SandboxDrainPolicy, now: Date): Sandbox {
    const held = this.withoutExpiredLeases(now).withBaseAt(now);

    if (!held.drainDue(policy, now)) {
      return held;
    }

    return held.isPlaced ? held.drain() : held.lost(now);
  }

  fetchesForBaseAt(now: Date): boolean {
    return (
      this.isOpen && this.isPlaced && (this.baseAt(now)?.isBuilding ?? false)
    );
  }

  takesBaseReportFrom(hostId: HostId): boolean {
    return this.buildsBase && this.isOn(hostId);
  }

  endBase(report: BaseBuildReport, hostId: HostId, at: Date): Sandbox {
    const base = this.baseAt(at);

    if (base === null || !this.takesBaseReportFrom(hostId)) {
      throw new InconsistentStateError(
        'sandbox',
        `builds no base, or host ${hostId.value} did not take its build`,
      );
    }

    const ended = this.with({ base: base.ended(report, at) });

    return ended.isOpen ? ended.drain() : ended;
  }

  endedWhenBaseTimedOut(now: Date): Sandbox {
    const timedOut = this.withBaseAt(now);

    if (timedOut === this || !timedOut.isOpen) {
      return timedOut;
    }

    return timedOut.isPlaced ? timedOut.drain() : timedOut.lost(now);
  }

  private withBaseAt(now: Date): Sandbox {
    const base = this.baseAt(now);

    return base === this.state.base ? this : this.with({ base });
  }

  private isHeldBy(holder: LeaseHolder): boolean {
    return this.state.leases.some((each) => each.isHeldBy(holder));
  }

  private withArchiveLease(
    holder: LeaseHolder,
    attempt: number,
    at: Date,
  ): Sandbox {
    return this.with({
      leases: [
        ...this.state.leases.filter((each) => !each.isHeldBy(holder)),
        SandboxLease.of(holder, at, attempt),
      ],
      idleSince: null,
    });
  }

  private withLeases(leases: readonly SandboxLease[], at: Date): Sandbox {
    const released = this.releasedTo(leases, at);

    if (
      this.state.idleSince === null &&
      released.state.idleSince !== null &&
      this.isOpen &&
      !this.isRetiring
    ) {
      released.record(
        new SandboxBecameIdle(this.state.id, this.state.workspaceId),
      );
    }

    return released.retiredWhenFree(at);
  }

  private releasedTo(leases: readonly SandboxLease[], at: Date): Sandbox {
    if (leases.some((each) => each.occupies)) {
      return this.with({ leases, idleSince: null });
    }

    return this.with({
      leases,
      idleSince: leases.length === 0 ? at : (this.state.idleSince ?? at),
    });
  }

  private retiredWhenFree(at: Date): Sandbox {
    if (!this.isRetiring || !this.isFreeAt(at)) {
      return this;
    }

    return this.isPlaced ? this.drain() : this.lost(at);
  }

  // No run holds it, and nobody is attached to it: a lease that ran out counts no more, swept or not. An archive does not count: its host keeps a draining sandbox for it.
  private isFreeAt(now: Date): boolean {
    return (
      !this.isAttachedAt(now) &&
      !this.state.leases.some((each) => each.isForRun)
    );
  }

  private requested(): Sandbox {
    this.record(new SandboxRequested(this.state.id, this.state.workspaceId));

    return this;
  }

  private with(changes: Partial<State>): Sandbox {
    const next = new Sandbox({ ...this.state, ...changes });
    next.inheritEvents(this);

    return next;
  }
}
