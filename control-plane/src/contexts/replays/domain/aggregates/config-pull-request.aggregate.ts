import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestRequested } from '@replays/domain/events/config-pull-request-requested.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
import { ConfigPullRequestTransitionError } from '@replays/domain/exceptions/config-pull-request-transition.error';
import { InvalidConfigPullRequestError } from '@replays/domain/exceptions/invalid-config-pull-request.error';
import {
  CONFIG_PULL_REQUEST_LIFECYCLE,
  type ConfigPullRequestEndEvent,
  type ConfigPullRequestEvent,
} from '@replays/domain/lifecycles/config-pull-request.lifecycle';
import type { ChangeStatus } from '@replays/domain/services/change-status';
import { BranchName } from '@replays/domain/value-objects/branch-name.vo';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type {
  CeilingRaise,
  RaisedCeiling,
} from '@replays/domain/value-objects/ceiling-raise.vo';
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
import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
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

const SEARCH_PREFIX = 8;

// A pick whose file in the repository stops its edit is tried again this often, and for this long before Spotlight gives it up.
export const BLOCKED_RETRY_MS = 60 * 60_000;

export const BLOCKED_FOR_MS = 7 * 24 * 60 * 60_000;

const ON_HOST_CONFIG_PULL_REQUEST_STATES = [
  'opened',
  'closing',
  'merged',
  'closed',
] as const satisfies readonly ConfigPullRequestState[];

const DUE_CONFIG_PULL_REQUEST_STATES = [
  'opening',
  'blocked',
  'closing',
] as const satisfies readonly ConfigPullRequestState[];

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
  // Its place among the pull request's closes, merges and reopens, as the GitHub context gives it. When Replays asked GitHub itself there is none, so the second GitHub closed it in stands in.
  readonly stateAt?: Date;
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

export interface ConfigPullRequestSource {
  readonly repository: Repository;
  readonly path: ConfigPath;
}

export interface PullRequestOnHost extends OpenedPullRequest {
  readonly path: ConfigPath;
  readonly checkedAt: Date;
  // When it last closed, merged or reopened, in the order the GitHub context gives them, to know one that is heard of late by.
  readonly stateAt: Date | null;
}

// Why Spotlight closes it: the live config moved on, or its canary did worse than live. For a stale one, the fields it writes that the live config moved on from; null when Spotlight could not tell which fields it writes.
type SpotlightCloses =
  | {
      readonly closingBecause: 'stale';
      readonly movedFields: readonly string[] | null;
    }
  | { readonly closingBecause: 'canary-failed'; readonly movedFields: null };

export type ClosedAs =
  | {
      readonly closedBecause: 'by-person';
      readonly closeFailure: null;
      readonly movedFields: null;
    }
  | {
      readonly closedBecause: 'stale';
      readonly closeFailure: ConfigPullRequestReason | null;
      readonly movedFields: readonly string[] | null;
    }
  | {
      readonly closedBecause: 'canary-failed';
      readonly closeFailure: ConfigPullRequestReason | null;
      readonly movedFields: null;
    };

// Where the live config is, seen from a config pull request: still where merging it makes its change, already at what it writes, or moved on, so that merging would undo what is live.
export type LiveStanding = 'pending' | 'live' | 'stale';

// The station's live config now, compared with the change a pull request proposes.
export interface LiveComparison {
  readonly fingerprint: StationFingerprint;
  // Null when Spotlight cannot tell which fields the change writes.
  readonly status: ChangeStatus | null;
}

export type ConfigPullRequestStage = StateOf<
  ConfigPullRequestState,
  {
    opening: ConfigPullRequestSource & { readonly dueAt: Date };
    // The edit could not be written onto the file as it is in the repository; the pick is kept and tried again when due.
    blocked: ConfigPullRequestSource & {
      readonly dueAt: Date;
      readonly reason: ConfigPullRequestReason;
      readonly blockedSince: Date;
    };
    opened: PullRequestOnHost;
    closing: PullRequestOnHost & { readonly dueAt: Date } & SpotlightCloses;
    merged: PullRequestOnHost & {
      // When it merged, when the station first took the config it proposed, and how it was undone.
      readonly mergedAt: Date;
      readonly appliedAt: Date | null;
      readonly revert: ConfigPullRequestRevert | null;
    };
    closed: PullRequestOnHost & ClosedAs;
    failed: {
      readonly source: ConfigPullRequestSource | null;
      readonly reason: ConfigPullRequestReason;
    };
  }
>;

type StageAt<K extends ConfigPullRequestState> = Extract<
  ConfigPullRequestStage,
  { readonly kind: K }
>;

const isStageAt = <K extends ConfigPullRequestState>(
  stage: ConfigPullRequestStage,
  kinds: readonly K[],
): stage is StageAt<K> => kinds.some((kind) => kind === stage.kind);

const onHostOf = (
  stage: StageAt<'opened' | 'closing' | 'closed'>,
): PullRequestOnHost => ({
  repository: stage.repository,
  path: stage.path,
  url: stage.url,
  number: stage.number,
  hostId: stage.hostId,
  basedOn: stage.basedOn,
  proposing: stage.proposing,
  checkedAt: stage.checkedAt,
  stateAt: stage.stateAt,
});

// A search's pick, or the claims a judge proposal would give the station's judge.
export type ConfigPullRequestOrigin =
  | {
      readonly kind: 'search';
      readonly searchId: SearchId;
      readonly candidateId: CandidateId;
    }
  | { readonly kind: 'judge'; readonly proposalId: JudgeProposalId }
  | { readonly kind: 'ceiling'; readonly raise: CeilingRaise }
  // Spotlight's pick that made the station worse, which this one undoes.
  | { readonly kind: 'revert'; readonly reverts: ConfigPullRequestId };

const JUDGE_CLAIMS = 'judge-claims';

const REVERT = 'revert';

const CEILING_NAMES = {
  search: 'search-ceiling',
  replay_check: 'replay-check-ceiling',
  search_month: 'monthly-ceiling',
} as const;

interface State {
  readonly id: ConfigPullRequestId;
  readonly origin: ConfigPullRequestOrigin;
  readonly station: ReplayedStation;
  readonly stationKey: string;
  readonly candidateName: CandidateName;
  readonly branch: BranchName;
  readonly stage: ConfigPullRequestStage;
  readonly retries: number;
  readonly lastCommit: CommitSha | null;
  // The files that commit adds to the repository for the station.
  readonly madeFiles: readonly string[];
  // Fixed when it opens, for a change proposed for a canary.
  readonly canaryRoute: CanaryRoute | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'candidate';

// What waits for its pull request, in the words a person reads.
const WAITING = {
  search: 'the pick',
  revert: 'the revert',
  judge: "the judge's claims",
  ceiling: 'the ceiling',
} as const satisfies Record<ConfigPullRequestOrigin['kind'], string>;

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
      origin: {
        kind: 'search',
        searchId: input.searchId,
        candidateId: input.candidateId,
      },
      station: input.station,
      stationKey: input.stationKey,
      candidateName: input.candidateName,
      branch: ConfigPullRequest.branchFor(input.searchId, input.candidateName),
      stage: ConfigPullRequest.attempted(input.source, input.lineKey, input.at),
      retries: 0,
      lastCommit: null,
      madeFiles: [],
      canaryRoute: null,
      createdAt: input.at,
      updatedAt: input.at,
      version: 0,
    });
    const { stage } = picked.state;

    picked.record(picked.wanted(input.by));

    if (stage.kind === 'failed') {
      picked.record(picked.failureOf(stage.reason));
    }

    return picked;
  }

  // The claims a judge proposal would give the station's judge, which a person decides on.
  static proposeJudge(input: {
    id: ConfigPullRequestId;
    proposalId: JudgeProposalId;
    station: ReplayedStation;
    stationKey: string;
    lineKey: string;
    source: ConfigSourceOf | null;
    at: Date;
    by: ChangeActor;
  }): ConfigPullRequest {
    const proposed = new ConfigPullRequest({
      id: input.id,
      origin: { kind: 'judge', proposalId: input.proposalId },
      station: input.station,
      stationKey: input.stationKey,
      candidateName: CandidateName.rehydrate(JUDGE_CLAIMS),
      branch: BranchName.of(
        `spotlight/${JUDGE_CLAIMS}-${input.proposalId.value.slice(0, SEARCH_PREFIX)}`,
      ),
      stage: ConfigPullRequest.attempted(input.source, input.lineKey, input.at),
      retries: 0,
      lastCommit: null,
      madeFiles: [],
      canaryRoute: null,
      createdAt: input.at,
      updatedAt: input.at,
      version: 0,
    });
    const { stage } = proposed.state;

    proposed.record(proposed.wanted(input.by));

    if (stage.kind === 'failed') {
      proposed.record(proposed.failureOf(stage.reason));
    }

    return proposed;
  }

  // A written ceiling raised to what a refused start needs, which a person approves by merging.
  static proposeCeiling(input: {
    id: ConfigPullRequestId;
    raise: CeilingRaise;
    station: ReplayedStation;
    stationKey: string;
    lineKey: string;
    source: ConfigSourceOf | null;
    at: Date;
    by: ChangeActor;
  }): ConfigPullRequest {
    const name = CEILING_NAMES[input.raise.ceiling];
    const proposed = new ConfigPullRequest({
      id: input.id,
      origin: { kind: 'ceiling', raise: input.raise },
      station: input.station,
      stationKey: input.stationKey,
      candidateName: CandidateName.rehydrate(name),
      branch: BranchName.of(
        `spotlight/${name}-${input.raise.to.amount}-${input.id.value.slice(0, SEARCH_PREFIX)}`,
      ),
      stage: ConfigPullRequest.attempted(input.source, input.lineKey, input.at),
      retries: 0,
      lastCommit: null,
      madeFiles: [],
      canaryRoute: null,
      createdAt: input.at,
      updatedAt: input.at,
      version: 0,
    });
    const { stage } = proposed.state;

    proposed.record(proposed.wanted(input.by));

    if (stage.kind === 'failed') {
      proposed.record(proposed.failureOf(stage.reason));
    }

    return proposed;
  }

  // The undoing of a pick of Spotlight's that made the station worse, which a person decides on as on the pick. It restores the config from before the pick, so it needs no search.
  static proposeRevert(input: {
    id: ConfigPullRequestId;
    of: ConfigPullRequest;
    lineKey: string;
    source: ConfigSourceOf | null;
    at: Date;
    by: ChangeActor;
  }): ConfigPullRequest {
    const { of } = input;

    if (!of.revertable) {
      throw new InvalidConfigPullRequestError(
        'reverts only a merged pick of a search whose config is still live',
      );
    }

    const proposed = new ConfigPullRequest({
      id: input.id,
      origin: { kind: 'revert', reverts: of.id },
      station: of.station,
      stationKey: of.state.stationKey,
      candidateName: CandidateName.rehydrate(REVERT),
      branch: BranchName.of(
        `spotlight/${REVERT}-${of.id.value.slice(0, SEARCH_PREFIX)}`,
      ),
      stage: ConfigPullRequest.attempted(input.source, input.lineKey, input.at),
      retries: 0,
      lastCommit: null,
      madeFiles: [],
      canaryRoute: null,
      createdAt: input.at,
      updatedAt: input.at,
      version: 0,
    });
    const { stage } = proposed.state;

    proposed.record(proposed.wanted(input.by));

    if (stage.kind === 'failed') {
      proposed.record(proposed.failureOf(stage.reason));
    }

    return proposed;
  }

  // A pick of a search, merged and applied, that nothing has undone yet: what a revert may undo.
  get revertable(): boolean {
    const { origin, stage } = this.state;

    return (
      origin.kind === 'search' &&
      stage.kind === 'merged' &&
      stage.appliedAt !== null &&
      stage.revert === null
    );
  }

  // Whether it may change the config the station's agents run on: a judge's change, or one that proposes the config it was based on (as a ceiling raise), leaves it as it was (R11-P1-102).
  get changesRunConfig(): boolean {
    const { basedOn, proposing } = this;

    return (
      this.state.origin.kind !== 'judge' &&
      !(basedOn !== null && proposing !== null && basedOn.equals(proposing))
    );
  }

  get reverts(): ConfigPullRequestId | null {
    const { origin } = this.state;

    return origin.kind === 'revert' ? origin.reverts : null;
  }

  static rehydrate(state: State): ConfigPullRequest {
    return new ConfigPullRequest(state);
  }

  private static attempted(
    source: ConfigSourceOf | null,
    lineKey: string,
    at: Date,
  ): ConfigPullRequestStage {
    return source
      ? {
          kind: 'opening',
          repository: source.repository,
          path: ConfigPath.of(source.path),
          dueAt: at,
        }
      : {
          kind: 'failed',
          source: null,
          reason: ConfigPullRequestReason.noSource(lineKey),
        };
  }

  get id(): ConfigPullRequestId {
    return this.state.id;
  }

  get origin(): ConfigPullRequestOrigin {
    return this.state.origin;
  }

  // Null for a judge proposal's pull request.
  get searchId(): SearchId | null {
    const { origin } = this.state;

    return origin.kind === 'search' ? origin.searchId : null;
  }

  get candidateId(): CandidateId | null {
    const { origin } = this.state;

    return origin.kind === 'search' ? origin.candidateId : null;
  }

  get ceilingRaise(): CeilingRaise | null {
    const { origin } = this.state;

    return origin.kind === 'ceiling' ? origin.raise : null;
  }

  // An open pull request raising this ceiling stands in for the offer to propose one.
  raisesWhileOpen(ceiling: RaisedCeiling): boolean {
    return this.isOpen && this.ceilingRaise?.ceiling === ceiling;
  }

  get judgeProposalId(): JudgeProposalId | null {
    const { origin } = this.state;

    return origin.kind === 'judge' ? origin.proposalId : null;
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

  get stage(): ConfigPullRequestStage {
    return this.state.stage;
  }

  get repository(): Repository | null {
    return this.source?.repository ?? null;
  }

  get path(): ConfigPath | null {
    return this.source?.path ?? null;
  }

  get branch(): BranchName {
    return this.state.branch;
  }

  get current(): ConfigPullRequestState {
    return this.state.stage.kind;
  }

  get url(): PullRequestUrl | null {
    return this.onHost?.url ?? null;
  }

  get number(): number | null {
    return this.onHost?.number ?? null;
  }

  get basedOn(): StationFingerprint | null {
    return this.onHost?.basedOn ?? null;
  }

  get proposing(): StationFingerprint | null {
    return this.onHost?.proposing ?? null;
  }

  get hostId(): number | null {
    return this.onHost?.hostId ?? null;
  }

  get checkedAt(): Date | null {
    return this.onHost?.checkedAt ?? null;
  }

  get stateAt(): Date | null {
    return this.onHost?.stateAt ?? null;
  }

  get closedBecause(): ConfigPullRequestCloseReason | null {
    const { stage } = this.state;

    if (stage.kind === 'closing') {
      return stage.closingBecause;
    }

    return stage.kind === 'closed' ? stage.closedBecause : null;
  }

  // For one Spotlight closes, or closed, as stale: the fields it writes that the live config moved on from.
  get movedFields(): readonly string[] | null {
    const { stage } = this.state;

    if (stage.kind === 'closing' || stage.kind === 'closed') {
      return stage.movedFields;
    }

    return null;
  }

  get closeFailure(): ConfigPullRequestReason | null {
    const { stage } = this.state;

    return stage.kind === 'closed' ? stage.closeFailure : null;
  }

  get hostPullRequest(): HostPullRequest | null {
    const { onHost } = this;

    return onHost
      ? { repository: onHost.repository, number: onHost.number }
      : null;
  }

  get isOpen(): boolean {
    return isStageAt(this.state.stage, OPEN_CONFIG_PULL_REQUEST_STATES);
  }

  get reason(): ConfigPullRequestReason | null {
    const { stage } = this.state;

    return stage.kind === 'failed' || stage.kind === 'blocked'
      ? stage.reason
      : null;
  }

  get blockedSince(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'blocked' ? stage.blockedSince : null;
  }

  get retries(): number {
    return this.state.retries;
  }

  get canaryRoute(): CanaryRoute | null {
    return this.state.canaryRoute;
  }

  get lastCommit(): CommitSha | null {
    return this.state.lastCommit;
  }

  get madeFiles(): readonly string[] {
    return this.state.madeFiles;
  }

  get dueAt(): Date | null {
    const { stage } = this.state;

    return isStageAt(stage, DUE_CONFIG_PULL_REQUEST_STATES)
      ? stage.dueAt
      : null;
  }

  get mergedAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'merged' ? stage.mergedAt : null;
  }

  get appliedAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'merged' ? stage.appliedAt : null;
  }

  get revert(): ConfigPullRequestRevert | null {
    const { stage } = this.state;

    return stage.kind === 'merged' ? stage.revert : null;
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
    const { dueAt } = this;

    return dueAt !== null && dueAt <= now;
  }

  claimed(until: Date): ConfigPullRequest {
    const due = this.stageIn(DUE_CONFIG_PULL_REQUEST_STATES);

    return this.with({ stage: { ...due, dueAt: until } });
  }

  commit(
    commit: CommitSha,
    madeFiles: readonly string[],
    at: Date,
  ): ConfigPullRequest {
    this.stageIn(['opening', 'blocked']);

    return this.with({ lastCommit: commit, madeFiles, updatedAt: at });
  }

  // Another commit of Spotlight's than the one it kept, as another server wrote it: nobody can tell which files that one made.
  holding(commit: CommitSha, at: Date): ConfigPullRequest {
    return commit === this.lastCommit ? this : this.commit(commit, [], at);
  }

  // Once its pull request may hold another commit than the one that made them. The next change then makes a new file, rather than write into one that may be somebody else's.
  withoutMadeFiles(): ConfigPullRequest {
    return this.with({ madeFiles: [] });
  }

  // Its commit is the one thing kept since this claim; anything more means that another server took it over, or that it was deleted.
  isStillClaimed(now: ConfigPullRequest | null): boolean {
    return now?.version === this.version + 1;
  }

  open(
    opened: OpenedPullRequest,
    at: Date,
    canaryRoute: CanaryRoute | null = null,
  ): ConfigPullRequest {
    const { station } = this.state;

    return this.knownOnHost(
      opened,
      at,
      canaryRoute,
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
  }

  // Somebody closed or merged it before Spotlight knew of it: nobody hears that it opened, and no canary of it starts.
  openedAndSettled(
    opened: OpenedPullRequest,
    close: HostClose,
    at: Date,
  ): ConfigPullRequest {
    return this.knownOnHost(opened, at, null, null).recordHostClose(close);
  }

  private knownOnHost(
    opened: OpenedPullRequest,
    at: Date,
    canaryRoute: CanaryRoute | null,
    news: ConfigPullRequestOpened | null,
  ): ConfigPullRequest {
    const { path, kind: was } = this.stageIn(
      CONFIG_PULL_REQUEST_LIFECYCLE.transitions.open.from,
    );
    const next = this.with({
      stage: {
        kind: this.next('open'),
        repository: opened.repository,
        path,
        url: opened.url,
        number: opened.number,
        hostId: opened.hostId,
        basedOn: opened.basedOn,
        proposing: opened.proposing,
        checkedAt: at,
        stateAt: null,
      },
      canaryRoute,
      updatedAt: at,
    });

    if (news) {
      next.record(news);
    }
    if (was === 'blocked') {
      next.record(
        new ConfigPullRequestUnblocked(
          this.state.id,
          this.state.station.workspaceId,
          at,
        ),
      );
    }

    return next;
  }

  // Stale once its station is gone, or the live config moved on from a field it writes. A change to a field it leaves alone keeps it open: merging keeps that field as the file has it (R11-P2-95). Without the fields it writes, any other live config makes it stale. Null once it is not open.
  standingAgainst(live: LiveComparison | null): LiveStanding | null {
    const { stage } = this.state;

    if (
      !isStageAt(
        stage,
        CONFIG_PULL_REQUEST_LIFECYCLE.transitions.closeAsStale.from,
      )
    ) {
      return null;
    }
    if (!live) {
      return 'stale';
    }
    if (live.fingerprint.equals(stage.basedOn)) {
      return 'pending';
    }
    if (live.fingerprint.equals(stage.proposing)) {
      return 'live';
    }

    return live.status === null || live.status.kind === 'drift'
      ? 'stale'
      : live.status.kind;
  }

  isStale(live: LiveComparison | null): boolean {
    return this.standingAgainst(live) === 'stale';
  }

  closeIfStale(live: LiveComparison | null, at: Date): ConfigPullRequest {
    const { stage } = this.state;

    return isStageAt(
      stage,
      CONFIG_PULL_REQUEST_LIFECYCLE.transitions.closeAsStale.from,
    ) && this.isStale(live)
      ? this.with({
          stage: {
            ...onHostOf(stage),
            kind: this.next('closeAsStale'),
            dueAt: at,
            closingBecause: 'stale',
            movedFields:
              live?.status?.kind === 'drift' ? live.status.fields : null,
          },
          retries: 0,
          updatedAt: at,
        })
      : this;
  }

  // Its config ran worse than live on the station's own tasks, so Spotlight closes it.
  closeAfterCanary(at: Date): ConfigPullRequest {
    const { stage } = this.state;

    return isStageAt(
      stage,
      CONFIG_PULL_REQUEST_LIFECYCLE.transitions.closeAfterCanary.from,
    )
      ? this.with({
          stage: {
            ...onHostOf(stage),
            kind: this.next('closeAfterCanary'),
            dueAt: at,
            closingBecause: 'canary-failed',
            movedFields: null,
          },
          retries: 0,
          updatedAt: at,
        })
      : this;
  }

  closeTried(message: string, at: Date): ConfigPullRequest {
    const closing = this.stageIn(['closing']);
    const retries = this.state.retries + 1;

    return retries >= MAX_RETRIES
      ? this.with({ retries }).closeFailed(
          ConfigPullRequestReason.of({ code: 'github-error', message }),
          at,
        )
      : this.with({
          retries,
          stage: {
            ...closing,
            dueAt: new Date(at.getTime() + retryAfterMs(retries)),
          },
          updatedAt: at,
        });
  }

  closeFailed(reason: ConfigPullRequestReason, at: Date): ConfigPullRequest {
    return this.ended('giveUpClosing', at, reason, null);
  }

  // Spotlight closed it on the code host, which says at what time.
  closed(at: Date, closedAt: Date | null): ConfigPullRequest {
    return this.ended('close', at, null, closedAt);
  }

  // Closes and reopens can be heard of late, twice or in any order. Only one later than the last it knows of says something new. A merge is always the last.
  recordHostClose(close: HostClose): ConfigPullRequest {
    const { stage } = this.state;
    const { at, stateAt = this.placeOfClose(at) } = close;

    if (close.merged) {
      return CONFIG_PULL_REQUEST_LIFECYCLE.can('mergeOnHost', stage.kind)
        ? this.ended('mergeOnHost', at, null, stateAt)
        : this;
    }
    if (!this.isNews(stateAt)) {
      return this;
    }
    if (stage.kind === 'closed') {
      return this.with({ stage: { ...stage, stateAt } });
    }

    return CONFIG_PULL_REQUEST_LIFECYCLE.can('closeOnHost', stage.kind)
      ? this.ended('closeOnHost', at, null, stateAt)
      : this;
  }

  reopened(at: Date, stateAt: Date = at): ConfigPullRequest {
    const { stage, station } = this.state;

    if (!this.isNews(stateAt)) {
      return this;
    }
    // The close it followed is still to come.
    if (stage.kind === 'opened' || stage.kind === 'closing') {
      return this.with({ stage: { ...stage, stateAt } });
    }
    if (
      !isStageAt(stage, CONFIG_PULL_REQUEST_LIFECYCLE.transitions.reopen.from)
    ) {
      return this;
    }

    const reopened = this.with({
      stage: {
        ...onHostOf(stage),
        kind: this.next('reopen'),
        checkedAt: at,
        stateAt,
      },
      updatedAt: at,
    });

    reopened.record(
      new ConfigPullRequestReopened(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        stage.closedBecause,
        stage.proposing,
        at,
      ),
    );

    return reopened;
  }

  // GitHub answers with whole seconds. One it still shows as closed after a reopen in that second closed after the reopen.
  private placeOfClose(at: Date): Date {
    const last = this.stateAt;

    return last !== null &&
      this.isOpen &&
      Math.floor(last.getTime() / 1000) === Math.floor(at.getTime() / 1000)
      ? new Date(Math.max(last.getTime() + 1, at.getTime()))
      : at;
  }

  private isNews(stateAt: Date): boolean {
    return this.stateAt === null || stateAt.getTime() > this.stateAt.getTime();
  }

  // The live config of a merged pull request's station: the first time it has the proposed change, the change took effect; once it did, a live config back at what the change was proved on undoes it. Where Spotlight can tell which fields the change writes, only those fields count, so a team's edit to another field before the merge does not hide either (R11-P2-95).
  liveSeen(live: LiveComparison | null, at: Date): ConfigPullRequest {
    const { stage } = this.state;

    if (stage.kind !== 'merged' || stage.revert !== null || !live) {
      return this;
    }

    const kind = live.status?.kind ?? null;

    if (live.fingerprint.equals(stage.proposing) || kind === 'live') {
      return stage.appliedAt === null
        ? this.with({ stage: { ...stage, appliedAt: at } })
        : this;
    }

    return stage.appliedAt !== null &&
      (live.fingerprint.equals(stage.basedOn) || kind === 'pending')
      ? this.reverted({ at, by: null, reason: null })
      : this;
  }

  reverted(revert: ConfigPullRequestRevert): ConfigPullRequest {
    const { station, stage } = this.state;

    if (stage.kind !== 'merged' || stage.revert !== null) {
      return this;
    }

    const reverted = this.with({
      stage: { ...stage, revert },
      updatedAt: revert.at,
    });

    reverted.record(
      new ConfigPullRequestReverted(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        revert.by,
        revert.at,
        stage.basedOn,
        stage.proposing,
      ),
    );

    return reverted;
  }

  checked(at: Date): ConfigPullRequest {
    const opened = this.stageIn(['opened']);

    return this.with({ stage: { ...opened, checkedAt: at } });
  }

  private ended(
    event: ConfigPullRequestEndEvent,
    at: Date,
    closeFailure: ConfigPullRequestReason | null,
    // Null when nothing closed on GitHub, or GitHub did not say when.
    stateAt: Date | null,
  ): ConfigPullRequest {
    const from = this.stageIn(
      CONFIG_PULL_REQUEST_LIFECYCLE.transitions[event].from,
    );
    const { station } = this.state;
    const onHost = {
      ...onHostOf(from),
      stateAt: stateAt && this.isNews(stateAt) ? stateAt : this.stateAt,
    };

    if (event === 'mergeOnHost') {
      const merged = this.with({
        stage: {
          ...onHost,
          kind: this.next(event),
          mergedAt: at,
          appliedAt: null,
          revert: null,
        },
        updatedAt: at,
      });

      merged.record(
        new ConfigPullRequestMerged(
          this.state.id,
          station.workspaceId,
          station.teamId,
          station.stationId,
          at,
          this.state.origin.kind !== 'ceiling',
        ),
      );

      return merged;
    }

    const closedAs: ClosedAs =
      from.kind === 'closing'
        ? from.closingBecause === 'stale'
          ? {
              closedBecause: 'stale',
              closeFailure,
              movedFields: from.movedFields,
            }
          : { closedBecause: 'canary-failed', closeFailure, movedFields: null }
        : { closedBecause: 'by-person', closeFailure: null, movedFields: null };
    const closed = this.with({
      stage: { ...onHost, ...closedAs, kind: this.next(event) },
      updatedAt: at,
    });

    closed.record(
      new ConfigPullRequestClosed(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        closedAs.closedBecause,
        onHost.basedOn,
        onHost.proposing,
        at,
      ),
    );

    return closed;
  }

  // Opening stopped: a pick the file in the repository stops is kept and tried again later, until it has waited too long; any other reason fails it.
  blocked(reason: ConfigPullRequestReason, at: Date): ConfigPullRequest {
    const stage = this.stageIn(
      CONFIG_PULL_REQUEST_LIFECYCLE.transitions.block.from,
    );

    if (!reason.waitsForSource) {
      return this.failed(reason, at);
    }
    // A revert whose fields someone changed after the pick does not wait: waiting would hold the station's one open pull request for what never applies (R11-P3-45).
    if (this.reverts && reason.code === 'base-changed') {
      return this.failed(
        ConfigPullRequestReason.of({
          code: reason.code,
          message: `${reason.attribute === null ? 'The config' : `\`${reason.attribute}\``} changed after the pick merged, so Spotlight leaves it as it is.`,
          attribute: reason.attribute,
          expression: reason.expression,
          wanted: reason.wanted,
        }),
        at,
      );
    }

    const blockedSince = stage.kind === 'blocked' ? stage.blockedSince : at;

    if (at.getTime() - blockedSince.getTime() >= BLOCKED_FOR_MS) {
      return this.failed(
        ConfigPullRequestReason.of({
          code: reason.code,
          message: `Spotlight kept ${WAITING[this.state.origin.kind]} for ${BLOCKED_FOR_MS / (24 * 60 * 60_000)} days, but could not write it onto the file in the repository. ${reason.message}`,
          attribute: reason.attribute,
          expression: reason.expression,
          wanted: reason.wanted,
        }),
        at,
      );
    }

    const blocked = this.with({
      stage: {
        kind: this.next('block'),
        repository: stage.repository,
        path: stage.path,
        dueAt: new Date(at.getTime() + BLOCKED_RETRY_MS),
        reason,
        blockedSince,
      },
      retries: 0,
      updatedAt: at,
    });

    if (stage.kind === 'opening') {
      const { station } = this.state;

      blocked.record(
        new ConfigPullRequestBlocked(
          this.state.id,
          station.workspaceId,
          station.teamId,
          reason,
          at,
        ),
      );
    }

    return blocked;
  }

  // The live config of the station is no longer the one the search tested the pick against, or the judge's claims were written for.
  liveMovedOn(at: Date): ConfigPullRequest {
    return this.failed(
      ConfigPullRequestReason.of({
        code: 'live-changed',
        message:
          this.state.origin.kind === 'judge'
            ? "The station's live config changed while the judge's claims waited for their pull request, so they were written for a config the station no longer runs."
            : "The station's live config changed while the pick waited for its pull request, so the search no longer tested the config the station runs.",
      }),
      at,
    );
  }

  // The file it waits on may have changed, so it is tried again now.
  retryBlocked(at: Date): ConfigPullRequest {
    const { stage } = this.state;

    return stage.kind === 'blocked' && stage.dueAt > at
      ? this.with({ stage: { ...stage, dueAt: at } })
      : this;
  }

  failed(reason: ConfigPullRequestReason, at: Date): ConfigPullRequest {
    const {
      repository,
      path,
      kind: was,
    } = this.stageIn(CONFIG_PULL_REQUEST_LIFECYCLE.transitions.fail.from);
    const failed = this.with({
      stage: { kind: this.next('fail'), source: { repository, path }, reason },
      updatedAt: at,
    });

    failed.record(failed.failureOf(reason));

    if (was === 'blocked') {
      failed.record(
        new ConfigPullRequestUnblocked(this.state.id, this.workspaceId, at),
      );
    }

    return failed;
  }

  tried(message: string, at: Date): ConfigPullRequest {
    const opening = this.stageIn(['opening', 'blocked']);

    if (opening.kind === 'blocked') {
      return this.blocked(opening.reason, at);
    }

    const retries = this.state.retries + 1;

    return retries >= MAX_RETRIES
      ? this.with({ retries }).failed(
          ConfigPullRequestReason.of({ code: 'github-error', message }),
          at,
        )
      : this.with({
          retries,
          stage: {
            ...opening,
            dueAt: new Date(at.getTime() + retryAfterMs(retries)),
          },
          updatedAt: at,
        });
  }

  delete(): ConfigPullRequest {
    const deleted = new ConfigPullRequest(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  private get source(): ConfigPullRequestSource | null {
    const { stage } = this.state;

    return stage.kind === 'failed'
      ? stage.source
      : { repository: stage.repository, path: stage.path };
  }

  private get onHost(): PullRequestOnHost | null {
    const { stage } = this.state;

    return isStageAt(stage, ON_HOST_CONFIG_PULL_REQUEST_STATES) ? stage : null;
  }

  private next<E extends ConfigPullRequestEvent>(
    event: E,
  ): (typeof CONFIG_PULL_REQUEST_LIFECYCLE.transitions)[E]['to'] {
    return CONFIG_PULL_REQUEST_LIFECYCLE.next(
      event,
      this.state.stage.kind,
      ({ from, allowed }) =>
        new ConfigPullRequestTransitionError(
          this.state.id.value,
          from,
          allowed,
        ),
    );
  }

  private stageIn<K extends ConfigPullRequestState>(
    kinds: readonly K[],
  ): StageAt<K> {
    const { stage } = this.state;

    if (!isStageAt(stage, kinds)) {
      throw new ConfigPullRequestTransitionError(
        this.state.id.value,
        stage.kind,
        kinds,
      );
    }

    return stage;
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
    const { origin } = this.state;
    const candidate = this.state.candidateName.value;
    const detail = ConfigPullRequestDetail.of(
      origin.kind === 'search'
        ? {
            searchId: origin.searchId.value,
            candidateId: origin.candidateId.value,
            candidate,
          }
        : origin.kind === 'judge'
          ? { judgeProposalId: origin.proposalId.value, candidate }
          : origin.kind === 'revert'
            ? { reverts: origin.reverts.value, candidate }
            : { raisedTo: origin.raise.to.amount, candidate },
    );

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
