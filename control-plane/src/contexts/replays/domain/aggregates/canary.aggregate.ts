import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { CanaryStarted } from '@replays/domain/events/canary-started.event';
import { CanaryEndedError } from '@replays/domain/exceptions/canary-ended.error';
import {
  CANARY_LIFECYCLE,
  type CanaryEvent,
} from '@replays/domain/lifecycles/canary.lifecycle';
import {
  CANARY_LEAST_SETTLED,
  type CanaryReading,
} from '@replays/domain/services/canary-reading';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import {
  CANARY_SHARE_RANGE,
  type CanaryEnding,
  type CanaryPass,
  type CanaryState,
} from '@replays/domain/value-objects/canary-state';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// The terms a canary is judged by, fixed when it starts.
export interface CanaryPlan {
  readonly share: number;
  readonly margin: number;
  readonly alpha: number;
  readonly endsAt: Date;
  readonly onPass: CanaryPass;
  // The most the variant arm may spend over what live would have for the same runs.
  readonly ceiling: number;
  readonly currency: string;
}

// Who approved the config to run: a person in Spotlight, or a reviewer approving its pull request on GitHub.
export type CanaryApproval =
  | { readonly by: 'person'; readonly userId: UserId }
  | { readonly by: 'review'; readonly login: string };

export interface CanaryEnd {
  readonly at: Date;
  readonly because: CanaryEnding;
  readonly by: UserId | null;
}

interface State {
  readonly id: CanaryId;
  readonly station: ReplayedStation;
  readonly pullRequestId: ConfigPullRequestId;
  readonly searchId: SearchId;
  readonly candidateId: CandidateId;
  readonly basedOn: StationFingerprint;
  readonly proposing: StationFingerprint;
  // The head commit of the pull request when it started: the only commit Spotlight merges after it passed.
  readonly commit: string | null;
  readonly plan: CanaryPlan;
  readonly approval: CanaryApproval;
  readonly startedAt: Date;
  readonly state: CanaryState;
  readonly end: CanaryEnd | null;
  readonly reading: CanaryReading | null;
  readonly readAt: Date | null;
  readonly version: number;
}

const AGGREGATE = 'canary';

const MOST_MARGIN = 0.25;

const problemOf = (state: State): string | null => {
  const { plan } = state;

  if (
    plan.share < CANARY_SHARE_RANGE.least ||
    plan.share > CANARY_SHARE_RANGE.most
  ) {
    return 'runs on a share outside its range';
  }
  if (!(plan.margin > 0 && plan.margin <= MOST_MARGIN)) {
    return 'has a margin outside (0, 0.25]';
  }
  if (!(plan.alpha > 0 && plan.alpha < 1) || !(plan.ceiling >= 0)) {
    return 'has an error rate or a ceiling it cannot be judged by';
  }
  if (plan.endsAt.getTime() <= state.startedAt.getTime()) {
    return 'ends before it starts';
  }
  if (state.basedOn.equals(state.proposing)) {
    return 'tries the config it is based on';
  }

  return (state.state === 'running') === (state.end !== null)
    ? 'is running with an end, or ended without one'
    : null;
};

const eventOf = (because: CanaryEnding): CanaryEvent => {
  switch (because) {
    case 'no-worse':
      return 'pass';
    case 'worse':
    case 'costlier':
      return 'fail';
    case 'window-ended':
      return 'runOut';
    case 'stopped-by-person':
    case 'pull-request-merged':
    case 'pull-request-closed':
    case 'live-changed':
    case 'canary-off':
      return 'stop';
  }
};

// An approved station config run on a share of a station's live tasks before it merges, and how it compares with live.
export class Canary extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static start(input: {
    id: CanaryId;
    station: ReplayedStation;
    pullRequestId: ConfigPullRequestId;
    searchId: SearchId;
    candidateId: CandidateId;
    basedOn: StationFingerprint;
    proposing: StationFingerprint;
    commit: string | null;
    plan: CanaryPlan;
    approval: CanaryApproval;
    at: Date;
  }): Canary {
    const started = Canary.rehydrate({
      id: input.id,
      station: input.station,
      pullRequestId: input.pullRequestId,
      searchId: input.searchId,
      candidateId: input.candidateId,
      basedOn: input.basedOn,
      proposing: input.proposing,
      commit: input.commit,
      plan: input.plan,
      approval: input.approval,
      startedAt: input.at,
      state: 'running',
      end: null,
      reading: null,
      readAt: null,
      version: 0,
    });

    started.record(
      new CanaryStarted(
        input.id,
        input.station.workspaceId,
        input.station.teamId,
        input.station.lineId,
        input.station.stationId,
        input.pullRequestId,
        input.at,
      ),
    );

    return started;
  }

  static rehydrate(state: State): Canary {
    const problem = problemOf(state);

    if (problem !== null) {
      throw new InconsistentStateError(AGGREGATE, problem);
    }

    return new Canary(state);
  }

  get id(): CanaryId {
    return this.state.id;
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get pullRequestId(): ConfigPullRequestId {
    return this.state.pullRequestId;
  }

  get searchId(): SearchId {
    return this.state.searchId;
  }

  get candidateId(): CandidateId {
    return this.state.candidateId;
  }

  get basedOn(): StationFingerprint {
    return this.state.basedOn;
  }

  get proposing(): StationFingerprint {
    return this.state.proposing;
  }

  get commit(): string | null {
    return this.state.commit;
  }

  get plan(): CanaryPlan {
    return this.state.plan;
  }

  get approval(): CanaryApproval {
    return this.state.approval;
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get current(): CanaryState {
    return this.state.state;
  }

  get end(): CanaryEnd | null {
    return this.state.end;
  }

  get reading(): CanaryReading | null {
    return this.state.reading;
  }

  get readAt(): Date | null {
    return this.state.readAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isRunning(): boolean {
    return this.state.state === 'running';
  }

  // The latest comparison: it ends the canary once it is clear, or once the window ran out.
  read(reading: CanaryReading, at: Date): Canary {
    if (!this.isRunning) {
      return this;
    }

    const read = this.with({ reading, readAt: at });
    const { decision } = reading;

    if (decision.kind === 'pass') {
      return read.ended('no-worse', at, null);
    }
    if (decision.kind === 'fail') {
      return read.ended(
        decision.on === 'cost' ? 'costlier' : 'worse',
        at,
        null,
      );
    }

    return at.getTime() >= this.state.plan.endsAt.getTime()
      ? read.ended('window-ended', at, null)
      : read;
  }

  // A person stopped it, or its pull request, the live config or the line's canary setting moved on.
  stop(because: CanaryEnding, at: Date, by: UserId | null = null): Canary {
    if (!this.isRunning) {
      throw new CanaryEndedError(this.state.id.value);
    }

    return this.ended(because, at, by);
  }

  // Runs settled on both arms, enough for the comparison to decide anything.
  get decides(): boolean {
    const reading = this.state.reading;

    return (
      reading !== null &&
      reading.live.settled >= CANARY_LEAST_SETTLED &&
      reading.variant.settled >= CANARY_LEAST_SETTLED
    );
  }

  // Its team was deleted.
  delete(): Canary {
    return new Canary(this.state, true);
  }

  private ended(because: CanaryEnding, at: Date, by: UserId | null): Canary {
    const state = CANARY_LIFECYCLE.next(eventOf(because), this.state.state);
    const ended = this.with({ state, end: { at, because, by } });
    const { station } = this.state;

    ended.record(
      new CanaryEnded(
        this.state.id,
        station.workspaceId,
        station.teamId,
        station.lineId,
        station.stationId,
        this.state.pullRequestId,
        state,
        because,
        this.state.plan.onPass,
        this.state.basedOn,
        this.state.proposing,
        at,
      ),
    );

    return ended;
  }

  private with(change: Partial<State>): Canary {
    const next = Canary.rehydrate({ ...this.state, ...change });

    next.inheritEvents(this);

    return next;
  }
}
