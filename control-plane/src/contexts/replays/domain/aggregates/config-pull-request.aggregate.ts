import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestRequested } from '@replays/domain/events/config-pull-request-requested.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { ConfigPullRequestTransitionError } from '@replays/domain/exceptions/config-pull-request-transition.error';
import {
  CONFIG_PULL_REQUEST_LIFECYCLE,
  type ConfigPullRequestEndEvent,
  type ConfigPullRequestEvent,
} from '@replays/domain/lifecycles/config-pull-request.lifecycle';
import { BranchName } from '@replays/domain/value-objects/branch-name.vo';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPath } from '@replays/domain/value-objects/config-path.vo';
import { ConfigPullRequestDetail } from '@replays/domain/value-objects/config-pull-request-detail.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import {
  type ConfigPullRequestCloseReason,
  type ConfigPullRequestState,
  OPEN_CONFIG_PULL_REQUEST_STATES,
} from '@replays/domain/value-objects/config-pull-request-state';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MAX_RETRIES = 5;

const FIRST_RETRY_MS = 30_000;

const RETRY_GROWTH = 4;

const retryAfterMs = (retries: number): number =>
  FIRST_RETRY_MS * RETRY_GROWTH ** (Math.min(retries, MAX_RETRIES) - 1);

const AGGREGATE = 'config pull request';

const SEARCH_PREFIX = 8;

const ON_HOST: readonly ConfigPullRequestState[] = [
  'opened',
  'closing',
  'merged',
  'closed',
];

const DUE: readonly ConfigPullRequestState[] = ['opening', 'closing'];

export interface OpenedPullRequest {
  readonly url: PullRequestUrl;
  readonly number: number;
  readonly hostId: number;
  readonly repository: Repository;
  readonly basedOn: StationFingerprint;
  readonly proposing: StationFingerprint;
}

export interface HostClose {
  readonly merged: boolean;
  readonly at: Date;
}

// How a merged config pull request was undone: by a revert pull request, or by an apply that brought back the config it was based on, when by is null.
export interface ConfigPullRequestRevert {
  readonly at: Date;
  readonly by: PullRequestUrl | null;
  readonly reason: string | null;
}

export interface HostPullRequest {
  readonly repository: Repository;
  readonly number: number;
}

export interface ConfigSourceOf {
  readonly repository: Repository;
  readonly path: string;
}

interface State {
  readonly id: ConfigPullRequestId;
  readonly searchId: SearchId;
  readonly candidateId: CandidateId;
  readonly station: ReplayedStation;
  readonly stationKey: string;
  readonly candidateName: CandidateName;
  readonly repository: Repository | null;
  readonly path: ConfigPath | null;
  readonly branch: BranchName;
  readonly state: ConfigPullRequestState;
  readonly url: PullRequestUrl | null;
  readonly number: number | null;
  readonly hostId: number | null;
  readonly basedOn: StationFingerprint | null;
  readonly proposing: StationFingerprint | null;
  readonly checkedAt: Date | null;
  readonly closedBecause: ConfigPullRequestCloseReason | null;
  readonly closeFailure: ConfigPullRequestReason | null;
  readonly reason: ConfigPullRequestReason | null;
  readonly retries: number;
  readonly lastCommit: CommitSha | null;
  readonly dueAt: Date | null;
  // Once merged: when, when the station first took the config it proposed, and how it was undone.
  readonly mergedAt: Date | null;
  readonly appliedAt: Date | null;
  readonly revert: ConfigPullRequestRevert | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'candidate';

export class ConfigPullRequest extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static branchFor(
    searchId: SearchId,
    candidateName: CandidateName,
  ): BranchName {
    return BranchName.of(
      `spotlight/search-${searchId.value.slice(0, SEARCH_PREFIX)}-${slugOf(candidateName.value)}`,
    );
  }

  static pick(input: {
    id: ConfigPullRequestId;
    searchId: SearchId;
    candidateId: CandidateId;
    station: ReplayedStation;
    stationKey: string;
    candidateName: CandidateName;
    lineKey: string;
    source: ConfigSourceOf | null;
    at: Date;
    by: ChangeActor;
  }): ConfigPullRequest {
    const picked = new ConfigPullRequest({
      id: input.id,
      searchId: input.searchId,
      candidateId: input.candidateId,
      station: input.station,
      stationKey: input.stationKey,
      candidateName: input.candidateName,
      branch: ConfigPullRequest.branchFor(input.searchId, input.candidateName),
      createdAt: input.at,
      lastCommit: null,
      mergedAt: null,
      appliedAt: null,
      revert: null,
      version: 0,
      ...ConfigPullRequest.attempted(input.source, input.lineKey, input.at),
    });

    picked.record(picked.wanted(input.by));

    if (picked.state.reason) {
      picked.record(picked.failureOf(picked.state.reason));
    }

    return picked;
  }

  static rehydrate(state: State): ConfigPullRequest {
    const { state: current, url, reason, repository, path } = state;

    const onHost = ON_HOST.includes(current);

    if (
      [
        url,
        state.number,
        state.hostId,
        state.basedOn,
        state.proposing,
        state.checkedAt,
      ].some((each) => (each !== null) !== onHost)
    ) {
      throw new InconsistentStateError(
        AGGREGATE,
        'has a pull request link, number, code host id, fingerprints and check time when, and only when, it opened',
      );
    }
    if (
      state.closeFailure !== null &&
      (current !== 'closed' || state.closedBecause !== 'stale')
    ) {
      throw new InconsistentStateError(
        AGGREGATE,
        'records a close failure only once it closed as stale',
      );
    }
    if (
      (current === 'closing' || current === 'closed') !==
        (state.closedBecause !== null) ||
      (current === 'closing' && state.closedBecause !== 'stale')
    ) {
      throw new InconsistentStateError(
        AGGREGATE,
        'says why it closed when, and only when, it closes or closed',
      );
    }
    if ((current === 'failed') !== (reason !== null)) {
      throw new InconsistentStateError(
        AGGREGATE,
        'says why when, and only when, it failed',
      );
    }
    if (current !== 'failed' && (repository === null || path === null)) {
      throw new InconsistentStateError(
        AGGREGATE,
        'knows the repository and file it opens against unless it failed',
      );
    }
    if (DUE.includes(current) !== (state.dueAt !== null)) {
      throw new InconsistentStateError(
        AGGREGATE,
        'is due to be tried when, and only when, it is opening or closing',
      );
    }
    if (
      (current === 'merged') !== (state.mergedAt !== null) ||
      (current !== 'merged' &&
        (state.appliedAt !== null || state.revert !== null))
    ) {
      throw new InconsistentStateError(
        AGGREGATE,
        'knows when it merged, took effect or was undone only once merged',
      );
    }
    return new ConfigPullRequest(state);
  }

  private static attempted(
    source: ConfigSourceOf | null,
    lineKey: string,
    at: Date,
  ): Pick<
    State,
    | 'repository'
    | 'path'
    | 'state'
    | 'url'
    | 'number'
    | 'hostId'
    | 'basedOn'
    | 'proposing'
    | 'checkedAt'
    | 'closedBecause'
    | 'closeFailure'
    | 'reason'
    | 'retries'
    | 'dueAt'
    | 'updatedAt'
  > {
    return {
      repository: source?.repository ?? null,
      path: source ? ConfigPath.of(source.path) : null,
      state: source ? 'opening' : 'failed',
      url: null,
      number: null,
      hostId: null,
      basedOn: null,
      proposing: null,
      checkedAt: null,
      closedBecause: null,
      closeFailure: null,
      reason: source ? null : ConfigPullRequestReason.noSource(lineKey),
      retries: 0,
      dueAt: source ? at : null,
      updatedAt: at,
    };
  }

  get id(): ConfigPullRequestId {
    return this.state.id;
  }

  get searchId(): SearchId {
    return this.state.searchId;
  }

  get candidateId(): CandidateId {
    return this.state.candidateId;
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get workspaceId(): WorkspaceId {
    return this.state.station.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.station.teamId;
  }

  get stationKey(): string {
    return this.state.stationKey;
  }

  get candidateName(): CandidateName {
    return this.state.candidateName;
  }

  get repository(): Repository | null {
    return this.state.repository;
  }

  get path(): ConfigPath | null {
    return this.state.path;
  }

  get branch(): BranchName {
    return this.state.branch;
  }

  get current(): ConfigPullRequestState {
    return this.state.state;
  }

  get url(): PullRequestUrl | null {
    return this.state.url;
  }

  get number(): number | null {
    return this.state.number;
  }

  get basedOn(): StationFingerprint | null {
    return this.state.basedOn;
  }

  get proposing(): StationFingerprint | null {
    return this.state.proposing;
  }

  get hostId(): number | null {
    return this.state.hostId;
  }

  get checkedAt(): Date | null {
    return this.state.checkedAt;
  }

  get closedBecause(): ConfigPullRequestCloseReason | null {
    return this.state.closedBecause;
  }

  get closeFailure(): ConfigPullRequestReason | null {
    return this.state.closeFailure;
  }

  get hostPullRequest(): HostPullRequest | null {
    const { repository, number } = this.state;

    return repository && number !== null ? { repository, number } : null;
  }

  get isOpen(): boolean {
    return (
      OPEN_CONFIG_PULL_REQUEST_STATES as readonly ConfigPullRequestState[]
    ).includes(this.state.state);
  }

  get reason(): ConfigPullRequestReason | null {
    return this.state.reason;
  }

  get retries(): number {
    return this.state.retries;
  }

  get lastCommit(): CommitSha | null {
    return this.state.lastCommit;
  }

  get dueAt(): Date | null {
    return this.state.dueAt;
  }

  get mergedAt(): Date | null {
    return this.state.mergedAt;
  }

  get appliedAt(): Date | null {
    return this.state.appliedAt;
  }

  get revert(): ConfigPullRequestRevert | null {
    return this.state.revert;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get updatedAt(): Date {
    return this.state.updatedAt;
  }

  get version(): number {
    return this.state.version;
  }

  isDue(now: Date): boolean {
    return this.state.dueAt !== null && this.state.dueAt <= now;
  }

  claimed(until: Date): ConfigPullRequest {
    this.mustBe('opening', 'closing');

    return this.with({ dueAt: until });
  }

  commit(commit: CommitSha, at: Date): ConfigPullRequest {
    this.mustBe('opening');

    return this.with({ lastCommit: commit, updatedAt: at });
  }

  open(opened: OpenedPullRequest, at: Date): ConfigPullRequest {
    const next = this.with({
      state: this.next('open'),
      repository: opened.repository,
      url: opened.url,
      number: opened.number,
      hostId: opened.hostId,
      basedOn: opened.basedOn,
      proposing: opened.proposing,
      checkedAt: at,
      dueAt: null,
      updatedAt: at,
    });
    const { station } = this.state;

    next.record(
      new ConfigPullRequestOpened(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        opened.proposing,
        opened.url,
        at,
      ),
    );

    return next;
  }

  isStale(live: StationFingerprint | null): boolean {
    const { state, basedOn, proposing } = this.state;

    return (
      CONFIG_PULL_REQUEST_LIFECYCLE.can('closeAsStale', state) &&
      !(
        live &&
        ((basedOn && live.equals(basedOn)) ||
          (proposing && live.equals(proposing)))
      )
    );
  }

  closeIfStale(live: StationFingerprint | null, at: Date): ConfigPullRequest {
    return this.isStale(live)
      ? this.with({
          state: this.next('closeAsStale'),
          closedBecause: 'stale',
          retries: 0,
          dueAt: at,
          updatedAt: at,
        })
      : this;
  }

  closeTried(message: string, at: Date): ConfigPullRequest {
    this.mustBe('closing');

    const retries = this.state.retries + 1;

    return retries >= MAX_RETRIES
      ? this.with({ retries }).closeFailed(
          ConfigPullRequestReason.of({ code: 'github-error', message }),
          at,
        )
      : this.with({
          retries,
          dueAt: new Date(at.getTime() + retryAfterMs(retries)),
          updatedAt: at,
        });
  }

  closeFailed(reason: ConfigPullRequestReason, at: Date): ConfigPullRequest {
    return this.with({ closeFailure: reason }).ended('giveUpClosing', at);
  }

  closed(at: Date): ConfigPullRequest {
    return this.ended('close', at);
  }

  recordHostClose(close: HostClose): ConfigPullRequest {
    const event = close.merged ? 'mergeOnHost' : 'closeOnHost';

    return CONFIG_PULL_REQUEST_LIFECYCLE.can(event, this.state.state)
      ? this.ended(event, close.at)
      : this;
  }

  reopened(at: Date): ConfigPullRequest {
    const { state, closedBecause, proposing, station } = this.state;

    if (!CONFIG_PULL_REQUEST_LIFECYCLE.can('reopen', state)) {
      return this;
    }
    if (!closedBecause || !proposing) {
      throw new InconsistentStateError(
        AGGREGATE,
        'reopens only once it closed',
      );
    }

    const reopened = this.with({
      state: this.next('reopen'),
      closedBecause: null,
      closeFailure: null,
      checkedAt: at,
      updatedAt: at,
    });

    reopened.record(
      new ConfigPullRequestReopened(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        closedBecause,
        proposing,
        at,
      ),
    );

    return reopened;
  }

  // The live config of a merged pull request's station: the first time it is the proposed config, the change took effect; once it did, a live config back at the one it was based on undoes it.
  liveSeen(live: StationFingerprint | null, at: Date): ConfigPullRequest {
    const { state, basedOn, proposing, appliedAt, revert } = this.state;

    if (state !== 'merged' || revert !== null || !live || !proposing) {
      return this;
    }

    if (live.equals(proposing)) {
      return appliedAt === null ? this.with({ appliedAt: at }) : this;
    }

    return appliedAt !== null && basedOn?.equals(live)
      ? this.reverted({ at, by: null, reason: null })
      : this;
  }

  reverted(revert: ConfigPullRequestRevert): ConfigPullRequest {
    if (this.state.state !== 'merged' || this.state.revert !== null) {
      return this;
    }

    const { station } = this.state;
    const reverted = this.with({ revert, updatedAt: revert.at });

    reverted.record(
      new ConfigPullRequestReverted(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        revert.by,
        revert.at,
      ),
    );

    return reverted;
  }

  checked(at: Date): ConfigPullRequest {
    this.mustBe('opened');

    return this.with({ checkedAt: at });
  }

  private ended(event: ConfigPullRequestEndEvent, at: Date): ConfigPullRequest {
    const { station, basedOn, proposing } = this.state;
    const state = this.next(event);

    if (event === 'mergeOnHost') {
      const merged = this.with({
        state,
        closedBecause: null,
        closeFailure: null,
        dueAt: null,
        mergedAt: at,
        updatedAt: at,
      });

      merged.record(
        new ConfigPullRequestMerged(
          this.state.id,
          station.workspaceId,
          station.teamId,
          station.stationId,
          at,
        ),
      );

      return merged;
    }

    if (!basedOn || !proposing) {
      throw new InconsistentStateError(AGGREGATE, 'closes only once it opened');
    }

    const because: ConfigPullRequestCloseReason =
      this.state.state === 'closing' ? 'stale' : 'by-person';
    const closed = this.with({
      state,
      closedBecause: because,
      dueAt: null,
      updatedAt: at,
    });

    closed.record(
      new ConfigPullRequestClosed(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        because,
        basedOn,
        proposing,
        at,
      ),
    );

    return closed;
  }

  failed(reason: ConfigPullRequestReason, at: Date): ConfigPullRequest {
    const failed = this.with({
      state: this.next('fail'),
      reason,
      dueAt: null,
      updatedAt: at,
    });

    failed.record(failed.failureOf(reason));

    return failed;
  }

  tried(message: string, at: Date): ConfigPullRequest {
    this.mustBe('opening');

    const retries = this.state.retries + 1;

    return retries >= MAX_RETRIES
      ? this.with({ retries }).failed(
          ConfigPullRequestReason.of({ code: 'github-error', message }),
          at,
        )
      : this.with({
          retries,
          dueAt: new Date(at.getTime() + retryAfterMs(retries)),
          updatedAt: at,
        });
  }

  delete(): ConfigPullRequest {
    const deleted = new ConfigPullRequest(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  private next(event: ConfigPullRequestEvent): ConfigPullRequestState {
    return CONFIG_PULL_REQUEST_LIFECYCLE.next(
      event,
      this.state.state,
      ({ from, allowed }) =>
        new ConfigPullRequestTransitionError(
          this.state.id.value,
          from,
          allowed,
        ),
    );
  }

  private mustBe(...states: readonly ConfigPullRequestState[]): void {
    if (!states.includes(this.state.state)) {
      throw new ConfigPullRequestTransitionError(
        this.state.id.value,
        this.state.state,
        states,
      );
    }
  }

  private failureOf(reason: ConfigPullRequestReason): ConfigPullRequestFailed {
    return new ConfigPullRequestFailed(this.state.id, this.workspaceId, reason);
  }

  private wanted(by: ChangeActor): ConfigPullRequestRequested {
    const changed = {
      resource: 'config-pull-request' as const,
      id: this.state.id.value,
      key: this.state.branch,
    };
    const detail = ConfigPullRequestDetail.of({
      searchId: this.state.searchId.value,
      candidateId: this.state.candidateId.value,
      candidate: this.state.candidateName.value,
    });

    return new ConfigPullRequestRequested(
      this.state.id,
      this.teamId,
      ConfigurationChange.created(changed, by, detail),
    );
  }

  private with(part: Partial<State>): ConfigPullRequest {
    const next = new ConfigPullRequest({ ...this.state, ...part });

    next.inheritEvents(this);

    return next;
  }
}
