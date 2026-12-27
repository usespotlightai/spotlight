import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import {
  type SkipDetail,
  StationSearchSkipped,
} from '@replays/domain/events/station-search-skipped.event';
import { RequestLimitReachedError } from '@replays/domain/exceptions/request-limit-reached.error';
import { SearchInCooldownError } from '@replays/domain/exceptions/search-in-cooldown.error';
import { requestsResetAfter } from '@replays/domain/services/search-schedule';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import {
  type SearchSkipReason,
  waitsOnSetTasks,
} from '@replays/domain/value-objects/search-skip-reason';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface RequestTally {
  readonly day: string;
  readonly counted: readonly CandidateId[];
}

const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export interface SearchSkip {
  readonly reason: SearchSkipReason;
  readonly at: Date;
  // For a written ceiling too low to search, the raise that would pay for the search.
  readonly raise: CeilingRaise | null;
}

interface ReplacedSchedule {
  readonly lastStartedAt: Date | null;
  readonly lastSkip: SearchSkip | null;
  readonly alertPendingSince: Date | null;
  readonly checkAfter: Date;
  // No longer read; kept so that the release before can still read a pending start.
  readonly startedCheckAfter: Date;
}

export const PENDING_STEP_LEASE_MS = 10 * 60 * 1000;

export interface SearchStepKey {
  readonly kind: 'start' | 'join';
  readonly searchId: SearchId;
  readonly request: CandidateId | null;
}

export interface PendingSearchStep extends SearchStepKey {
  readonly at: Date;
  readonly candidates: readonly CandidateId[];
  readonly searched: readonly TaskId[];
  readonly addedTasks: readonly TaskId[];
  readonly replaced: ReplacedSchedule | null;
}

const isStep = (step: SearchStepKey, key: SearchStepKey): boolean =>
  step.kind === key.kind &&
  step.searchId.equals(key.searchId) &&
  (key.kind === 'start' ||
    (key.request !== null && (step.request?.equals(key.request) ?? false)));

const joins = (
  step: SearchStepKey,
  searchId: SearchId,
  request: CandidateId,
): boolean => isStep(step, { kind: 'join', searchId, request });

// The release before could count two requests that join one search at the same moment, so putting one in the other's place may name it twice.
const eachOnce = (requests: readonly CandidateId[]): readonly CandidateId[] =>
  requests.filter(
    (each, at) => !requests.slice(0, at).some((other) => other.equals(each)),
  );

const includes = (tasks: readonly TaskId[], task: TaskId): boolean =>
  tasks.some((each) => each.equals(task));

const sameTime = (one: Date | null, other: Date | null): boolean =>
  one?.getTime() === other?.getTime();

const earlierOf = (one: Date, other: Date): Date => (one < other ? one : other);

const earlier = (one: Date | null, other: Date | null): Date | null =>
  one && other ? earlierOf(one, other) : (one ?? other);

interface State {
  readonly station: ReplayedStation;
  readonly setId: ReplaySetId;
  readonly lastStartedAt: Date | null;
  readonly lastSkip: SearchSkip | null;
  readonly searchedTasks: readonly TaskId[];
  readonly alertPendingSince: Date | null;
  readonly rejected: readonly StationFingerprint[];
  readonly rejectedAgainst: StationFingerprint | null;
  readonly lastRejectedAt: Date | null;
  readonly lastImprovedAt: Date | null;
  readonly requests: RequestTally | null;
  readonly pendingSteps: readonly PendingSearchStep[];
  readonly checkAfter: Date;
  readonly version: number;
}

const later = (one: Date | null, other: Date | null): Date | null =>
  one && other ? (one > other ? one : other) : (one ?? other);

export class StationSearchSchedule extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static create(input: {
    station: ReplayedStation;
    setId: ReplaySetId;
    at: Date;
  }): StationSearchSchedule {
    return new StationSearchSchedule({
      station: input.station,
      setId: input.setId,
      lastStartedAt: null,
      lastSkip: null,
      searchedTasks: [],
      alertPendingSince: null,
      rejected: [],
      rejectedAgainst: null,
      lastRejectedAt: null,
      lastImprovedAt: null,
      requests: null,
      pendingSteps: [],
      checkAfter: input.at,
      version: 0,
    });
  }

  static rehydrate(state: State): StationSearchSchedule {
    if (
      state.searchedTasks.some((each, at) =>
        state.searchedTasks.slice(0, at).some((other) => other.equals(each)),
      )
    ) {
      throw new InconsistentStateError(
        'station search schedule',
        'records each searched task once',
      );
    }
    if (
      state.rejected.some((each, at) =>
        state.rejected.slice(0, at).some((other) => other.equals(each)),
      )
    ) {
      throw new InconsistentStateError(
        'station search schedule',
        'records each rejected config once',
      );
    }
    if (state.rejected.length > 0 !== (state.rejectedAgainst !== null)) {
      throw new InconsistentStateError(
        'station search schedule',
        'knows the live config that configs were rejected against when, and only when, one is rejected',
      );
    }

    if (state.requests && state.requests.counted.length < 1) {
      throw new InconsistentStateError(
        'station search schedule',
        'counts at least 1 request on the day it records',
      );
    }
    if (
      state.requests?.counted.some((each, at, all) =>
        all.slice(0, at).some((other) => other.equals(each)),
      )
    ) {
      throw new InconsistentStateError(
        'station search schedule',
        'counts each request once',
      );
    }
    if (
      state.pendingSteps.some(
        (each, at, all) =>
          (each.kind === 'join' &&
            (each.request === null ||
              each.replaced !== null ||
              each.addedTasks.length > 0)) ||
          all.slice(0, at).some((other) => isStep(other, each)),
      )
    ) {
      throw new InconsistentStateError(
        'station search schedule',
        'records each pending start or join once',
      );
    }

    return new StationSearchSchedule({
      ...state,
      searchedTasks: [...state.searchedTasks],
      rejected: [...state.rejected],
      pendingSteps: [...state.pendingSteps],
    });
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get stationId(): StationId {
    return this.state.station.stationId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.station.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.station.teamId;
  }

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get lastStartedAt(): Date | null {
    return this.state.lastStartedAt;
  }

  get lastSkip(): SearchSkip | null {
    return this.state.lastSkip;
  }

  // While searches skip the station for a ceiling too low, the raise that pays for one, from the ceiling the policy writes now.
  ceilingRaiseUnder(policy: SearchPolicy | null): CeilingRaise | null {
    const skip = this.state.lastSkip;

    return skip?.reason === 'ceiling-too-low' && skip.raise && policy?.enabled
      ? policy.raiseTo(skip.raise.to)
      : null;
  }

  get searchedTasks(): readonly TaskId[] {
    return this.state.searchedTasks;
  }

  get alertPendingSince(): Date | null {
    return this.state.alertPendingSince;
  }

  get rejected(): readonly StationFingerprint[] {
    return this.state.rejected;
  }

  get rejectedAgainst(): StationFingerprint | null {
    return this.state.rejectedAgainst;
  }

  get lastRejectedAt(): Date | null {
    return this.state.lastRejectedAt;
  }

  get requests(): RequestTally | null {
    return this.state.requests;
  }

  takesRequestOn(at: Date, requestsPerDay: number): boolean {
    const { requests } = this.state;

    return (
      requests === null ||
      requests.day !== dayOf(at) ||
      requests.counted.length < requestsPerDay
    );
  }

  // A search counts once a day: a request that joins one already counted that day takes none.
  takesJoinOn(
    at: Date,
    requestsPerDay: number,
    searchId: SearchId,
    ofSearch: (request: CandidateId) => boolean,
  ): boolean {
    return (
      this.countedToday(at, searchId, ofSearch) ||
      this.takesRequestOn(at, requestsPerDay)
    );
  }

  /** When the station counts its requests afresh after `at`. */
  requestsResetAfter(at: Date): Date {
    return requestsResetAfter(at);
  }

  get pendingSteps(): readonly PendingSearchStep[] {
    return this.state.pendingSteps;
  }

  get stepsPendingSince(): Date | null {
    return this.state.pendingSteps.reduce<Date | null>(
      (since, each) => earlier(since, each.at),
      null,
    );
  }

  requested(input: {
    searchId: SearchId;
    request: CandidateId;
    at: Date;
    requestsPerDay: number;
    // Whether a counted request is one the joined search holds.
    ofSearch: (request: CandidateId) => boolean;
  }): StationSearchSchedule {
    const counted = this.countedToday(input.at, input.searchId, input.ofSearch)
      ? this
      : this.counted(input.request, input.at, input.requestsPerDay);

    return counted.stepPending({
      kind: 'join',
      searchId: input.searchId,
      at: input.at,
      request: input.request,
      candidates: [input.request],
      searched: [],
      addedTasks: [],
      replaced: null,
    });
  }

  get lastImprovedAt(): Date | null {
    return this.state.lastImprovedAt;
  }

  get cooldownFrom(): Date | null {
    return later(this.state.lastStartedAt, this.state.lastRejectedAt);
  }

  hasRejected(fingerprint: StationFingerprint): boolean {
    return this.state.rejected.some((each) => each.equals(fingerprint));
  }

  get checkAfter(): Date {
    return this.state.checkAfter;
  }

  get version(): number {
    return this.state.version;
  }

  isDue(now: Date): boolean {
    return this.state.checkAfter <= now;
  }

  alerted(at: Date): StationSearchSchedule {
    return this.with({
      alertPendingSince: this.state.alertPendingSince ?? at,
      checkAfter: at < this.state.checkAfter ? at : this.state.checkAfter,
    });
  }

  // A skip that waited on the set's tasks is looked at again once they change.
  setChanged(at: Date): StationSearchSchedule {
    const waited = this.state.lastSkip?.reason;

    return waited !== undefined &&
      waitsOnSetTasks(waited) &&
      at < this.state.checkAfter
      ? this.with({ checkAfter: at })
      : this;
  }

  configRejected(
    fingerprint: StationFingerprint,
    against: StationFingerprint,
    at: Date,
  ): StationSearchSchedule {
    // A change that leaves the station's config as it was, as a raised ceiling does, rejects no config.
    if (fingerprint.equals(against)) {
      return this;
    }

    const kept = this.state.rejectedAgainst?.equals(against)
      ? this.state.rejected
      : [];

    return this.with({
      rejected: kept.some((each) => each.equals(fingerprint))
        ? kept
        : [...kept, fingerprint],
      rejectedAgainst: against,
      lastRejectedAt: later(this.state.lastRejectedAt, at),
    });
  }

  configReopened(fingerprint: StationFingerprint): StationSearchSchedule {
    const rejected = this.state.rejected.filter(
      (each) => !each.equals(fingerprint),
    );

    return this.with({
      rejected,
      rejectedAgainst: rejected.length > 0 ? this.state.rejectedAgainst : null,
    });
  }

  // A live config still at a rejected one is a revert that has not applied yet: the rejections hold until the live config moves elsewhere.
  liveChanged(live: StationFingerprint | null): StationSearchSchedule {
    const { rejectedAgainst, rejected } = this.state;
    const kept =
      live !== null &&
      (live.equals(rejectedAgainst ?? live) ||
        rejected.some((each) => each.equals(live)));

    return rejectedAgainst && !kept
      ? this.with({ rejected: [], rejectedAgainst: null })
      : this;
  }

  improved(at: Date): StationSearchSchedule {
    return this.with({
      lastImprovedAt: later(this.state.lastImprovedAt, at),
    });
  }

  postponed(checkAfter: Date): StationSearchSchedule {
    return this.with({ checkAfter });
  }

  // A skip for the reason the last one gave only moves when the station is looked at again; it says nothing anew.
  skipped(
    reason: SearchSkipReason,
    at: Date,
    checkAfter: Date,
    detail: SkipDetail | null = null,
    raise: CeilingRaise | null = null,
  ): StationSearchSchedule {
    const last = this.state.lastSkip;
    const repeated = last?.reason === reason;
    const skipped = this.with({
      lastSkip: { reason, at: repeated ? last.at : at, raise },
      checkAfter,
    });

    if (!repeated) {
      const { station } = this.state;

      skipped.record(
        new StationSearchSkipped(
          station.workspaceId,
          station.teamId,
          station.lineId,
          station.stationId,
          reason,
          at,
          detail,
        ),
      );
    }

    return skipped;
  }

  started(input: {
    searchId: SearchId;
    request: CandidateId | null;
    candidates: readonly CandidateId[];
    searched: readonly TaskId[];
    inSet: readonly TaskId[];
    at: Date;
    cooldownMilliseconds: number;
    requestsPerDay: number;
    // A search that only proposes a change for a canary replays none of the pattern's tasks, so its request takes none of the day's.
    countsRequest?: boolean;
  }): StationSearchSchedule {
    const { cooldownFrom } = this;
    const cooldownEnd = cooldownFrom
      ? new Date(cooldownFrom.getTime() + input.cooldownMilliseconds)
      : null;

    const kept = [...this.state.searchedTasks, ...input.searched].filter(
      (task) => input.inSet.some((each) => each.equals(task)),
    );
    const searchedTasks = kept.filter(
      (task, at) => !kept.slice(0, at).some((each) => each.equals(task)),
    );
    const searched = searchedTasks.filter((task) =>
      input.searched.some((each) => each.equals(task)),
    );
    const addedTasks = searchedTasks.filter(
      (task) => !this.state.searchedTasks.some((each) => each.equals(task)),
    );
    const step = {
      kind: 'start' as const,
      searchId: input.searchId,
      at: input.at,
      request: input.request,
      candidates: [...input.candidates],
      searched,
      addedTasks,
    };

    if (input.request) {
      const counted =
        (input.countsRequest ?? true)
          ? this.counted(input.request, input.at, input.requestsPerDay)
          : this;

      return counted
        .with({ searchedTasks })
        .stepPending({ ...step, replaced: null });
    }
    if (cooldownEnd && input.at < cooldownEnd) {
      throw new SearchInCooldownError(this.stationId, cooldownEnd);
    }

    const checkAfter = new Date(
      input.at.getTime() + input.cooldownMilliseconds,
    );

    return this.with({
      lastStartedAt: input.at,
      lastSkip: null,
      alertPendingSince: null,
      searchedTasks,
      checkAfter,
    }).stepPending({
      ...step,
      replaced: {
        lastStartedAt: this.state.lastStartedAt,
        lastSkip: this.state.lastSkip,
        alertPendingSince: this.state.alertPendingSince,
        checkAfter: this.state.checkAfter,
        startedCheckAfter: checkAfter,
      },
    });
  }

  stepConfirmed(key: SearchStepKey): StationSearchSchedule {
    const step = this.stepOf(key);
    const confirmed = this.resolved(key).countedBy(key);

    return step
      ? confirmed.with({
          pendingSteps: confirmed.state.pendingSteps.map((each) => ({
            ...each,
            addedTasks: each.addedTasks.filter(
              (task) => !includes(step.searched, task),
            ),
          })),
        })
      : confirmed;
  }

  stepWithdrawn(key: SearchStepKey): StationSearchSchedule {
    const step = this.stepOf(key);

    if (!step) {
      return this;
    }

    const { replaced } = step;
    const others = this.state.pendingSteps.filter((each) => !isStep(each, key));
    const searchedElsewhere = (task: TaskId) =>
      others.some((each) => includes(each.searched, task));
    const searchedTasks = this.state.searchedTasks.filter(
      (task) => !includes(step.addedTasks, task) || searchedElsewhere(task),
    );
    const handedOn = step.addedTasks.filter(searchedElsewhere);
    const withdrawn = this.resolved(key)
      .uncounted(
        step.request,
        others.find(
          (each) => each.kind === 'join' && each.searchId.equals(step.searchId),
        )?.request ?? null,
      )
      .with({
        searchedTasks,
        pendingSteps: others.map((each) => ({
          ...each,
          addedTasks: [
            ...each.addedTasks,
            ...handedOn.filter(
              (task) =>
                includes(each.searched, task) &&
                !includes(each.addedTasks, task) &&
                others.find((other) => includes(other.searched, task)) === each,
            ),
          ],
        })),
      });

    return replaced
      ? withdrawn.with({
          lastStartedAt: sameTime(this.state.lastStartedAt, step.at)
            ? replaced.lastStartedAt
            : this.state.lastStartedAt,
          lastSkip: this.state.lastSkip ?? replaced.lastSkip,
          alertPendingSince: earlier(
            this.state.alertPendingSince,
            replaced.alertPendingSince,
          ),
          // A look since may have made it wait for the period of the start it takes back.
          checkAfter: sameTime(this.state.lastStartedAt, step.at)
            ? earlierOf(this.state.checkAfter, replaced.checkAfter)
            : this.state.checkAfter,
        })
      : withdrawn;
  }

  // A search that ended without a verdict, or a request it dropped, learned nothing: the day takes its requests back.
  refunded(requests: (request: CandidateId) => boolean): StationSearchSchedule {
    const { requests: tally } = this.state;
    const counted = tally?.counted.filter((each) => !requests(each)) ?? [];

    return tally && counted.length < tally.counted.length
      ? this.with({
          requests: counted.length > 0 ? { day: tally.day, counted } : null,
        })
      : this;
  }

  delete(): StationSearchSchedule {
    const deleted = new StationSearchSchedule(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  private counted(
    request: CandidateId,
    at: Date,
    requestsPerDay: number,
  ): StationSearchSchedule {
    if (!this.takesRequestOn(at, requestsPerDay)) {
      throw new RequestLimitReachedError(
        this.stationId,
        requestsPerDay,
        this.requestsResetAfter(at),
      );
    }

    const day = dayOf(at);
    const { requests } = this.state;

    return this.with({
      requests: {
        day,
        counted: [...(requests?.day === day ? requests.counted : []), request],
      },
    });
  }

  // By a request the search holds, or by one that joins it at this moment.
  private countedToday(
    at: Date,
    searchId: SearchId,
    ofSearch: (request: CandidateId) => boolean,
  ): boolean {
    const { requests, pendingSteps } = this.state;

    return (
      requests?.day === dayOf(at) &&
      requests.counted.some(
        (counted) =>
          ofSearch(counted) ||
          pendingSteps.some((each) => joins(each, searchId, counted)),
      )
    );
  }

  // The day may count a search by a request that has not joined it yet, and may never. Once another one joined, it counts the search by that one.
  private countedBy({ kind, searchId, request }: SearchStepKey) {
    const { requests, pendingSteps } = this.state;

    if (kind !== 'join' || !request || !requests) {
      return this;
    }

    const counted = eachOnce(
      requests.counted.map((each) =>
        pendingSteps.some((step) => joins(step, searchId, each))
          ? request
          : each,
      ),
    );

    return this.with({ requests: { day: requests.day, counted } });
  }

  // Another request that joins the same search at this moment is counted in its place.
  private uncounted(
    request: CandidateId | null,
    instead: CandidateId | null,
  ): StationSearchSchedule {
    const { requests } = this.state;

    if (!request || !requests) {
      return this;
    }

    const counted = eachOnce(
      requests.counted.flatMap((each) =>
        each.equals(request) ? (instead ? [instead] : []) : [each],
      ),
    );

    return this.with({
      requests: counted.length > 0 ? { day: requests.day, counted } : null,
    });
  }

  private stepOf(key: SearchStepKey): PendingSearchStep | null {
    return this.state.pendingSteps.find((each) => isStep(each, key)) ?? null;
  }

  private stepPending(step: PendingSearchStep): StationSearchSchedule {
    return this.with({ pendingSteps: [...this.state.pendingSteps, step] });
  }

  private resolved(key: SearchStepKey): StationSearchSchedule {
    return this.stepOf(key)
      ? this.with({
          pendingSteps: this.state.pendingSteps.filter(
            (each) => !isStep(each, key),
          ),
        })
      : this;
  }

  private with(part: Partial<State>): StationSearchSchedule {
    const next = new StationSearchSchedule(
      { ...this.state, ...part },
      this.isDeleted,
    );

    next.inheritEvents(this);

    return next;
  }
}
