import type {
  StationChangeRefusal,
  StationChangeTestOutcome,
  StationChangeTestRequest,
  StationChangeTestScope,
} from '@replays/application/contracts/station-change-tests.contract';
import type { HarnessModelsPort } from '@replays/application/ports/harness-models.port';
import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import {
  type MonthRoom,
  type PendingRevert,
  type RefusalDetail,
  stationChangeRefusalReason,
} from '@replays/application/rendering/station-change-refusals';
import type { ReferenceFreshness } from '@replays/application/services/accepted-changes.service';
import type { CancelSearch } from '@replays/application/services/cancel-search.service';
import type {
  CheckSearchReadiness,
  SearchReadiness,
} from '@replays/application/services/check-search-readiness.service';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import type { PendingSearchSteps } from '@replays/application/services/pending-search-steps.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { resultPendingAt } from '@replays/application/services/result-pending';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import type { SetUsage } from '@replays/application/services/set-usage.service';
import type { StationSourceDrifts } from '@replays/application/services/source-drifts.service';
import type { StartSearch } from '@replays/application/services/start-search.service';
import type {
  LiveConfig,
  StationConfigs,
  ValidatedCandidate,
} from '@replays/application/services/station-configs.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type {
  ReplayedStation,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { MonthlyCeilingReachedError } from '@replays/domain/exceptions/monthly-ceiling-reached.error';
import { ReplaySetStationGoneError } from '@replays/domain/exceptions/replay-set-station-gone.error';
import { RequestLimitReachedError } from '@replays/domain/exceptions/request-limit-reached.error';
import { SearchCandidateNameTakenError } from '@replays/domain/exceptions/search-candidate-name-taken.error';
import { SearchInProgressError } from '@replays/domain/exceptions/search-in-progress.error';
import { SearchTakesNoRequestsError } from '@replays/domain/exceptions/search-takes-no-requests.error';
import { StationMovedOnError } from '@replays/domain/exceptions/station-moved-on.error';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import { UnsearchableRequestError } from '@replays/domain/exceptions/unsearchable-request.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import {
  patternSearchCeiling,
  patternSeedJudging,
  patternSeedRuns,
} from '@replays/domain/services/comparable-sample';
import { inTheFormOf } from '@replays/domain/services/field-comparison';
import { requestedAimOf } from '@replays/domain/services/pattern-gate';
import { patternTasksLackOf } from '@replays/domain/services/pattern-set-refresh';
import { pendingRevertOf } from '@replays/domain/services/pending-revert';
import { poolOf, type SpendPool } from '@replays/domain/services/search-month';
import {
  aimPastUntrustedReplays,
  nextMonthStartOf,
  requestRefusalOf,
} from '@replays/domain/services/search-schedule';
import {
  nameProblem,
  type SearchSeedConfig,
  searchedRequestOf,
} from '@replays/domain/services/searched-proposal';
import { isBlock } from '@replays/domain/value-objects/block-shape';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import type { SetHolder } from '@replays/domain/value-objects/set-holder';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// Why a pattern search could not take the pattern's tasks in, or pay for replaying them.
const SET_REFUSALS: ReadonlySet<StationChangeRefusal> = new Set([
  'replay-set-in-use',
  'pattern-tasks-unreplayable',
  // A quiet pattern waits for room no more than for a set in use.
  'pattern-tasks-without-room',
  'pattern-unaffordable',
]);

interface ReadinessAsk {
  readonly set: ReplaySet;
  readonly schedule: StationSearchSchedule;
  readonly policy: SearchPolicy;
  readonly live: LiveConfig;
  readonly request: StationChangeTestRequest;
  readonly aim: PatternAim | null;
}

// Whether the set took the pattern's tasks in: not yet asked, refreshed, held in use, or not refreshed for another reason. Unsaved: as a refresh would leave it, for a first look at the ask, or once the scheduled search that still holds it stops.
type SetRefresh =
  | { readonly kind: 'before' | 'refreshed' | 'not-refreshed' }
  | { readonly kind: 'unsaved'; readonly set: ReplaySet }
  | { readonly kind: 'held'; readonly holder: SetHolder };

// How often a request tries to join a search that goes on to its next iteration each time.
const JOIN_ATTEMPTS = 3;

// How often a request to replace a scheduled search looks at the station again when it changed before the new one started.
const REPLACE_ATTEMPTS = 3;

// What another request may hold while the search it starts or joins is not saved yet.
const isSpent = (outcome: StationChangeTestOutcome): boolean =>
  outcome.outcome === 'refused' &&
  (outcome.code === 'request-limit' || outcome.code === 'monthly-ceiling');

// How often a request that found nothing left looks for a search to join, waiting longer each time.
const LOOKS = 3;

const LOOK_PAUSE_MS = 200;

const NAME_TAKEN = 'names another candidate of the running search already';

interface Proposal {
  readonly name: CandidateName;
  readonly hypothesis: Hypothesis;
  readonly hiding: readonly KeptFinding[];
  readonly validated: Extract<ValidatedCandidate, { ok: true }>;
  readonly address: StationPath;
  readonly requester: UserId;
}

interface Ask {
  readonly name: CandidateName;
  readonly hypothesis: Hypothesis;
  readonly requester: UserId | null;
}

type Checked =
  | { readonly ok: true; readonly proposal: Proposal }
  | { readonly ok: true; readonly ask: Ask }
  | { readonly ok: false; readonly outcome: StationChangeTestOutcome };

const invalid = (
  problems: readonly ConfigurationProblem[],
): StationChangeTestOutcome => ({
  outcome: 'invalid',
  problems: problems.map((each) => ({
    path: each.field.rendered,
    reason: each.reason,
  })),
});

const scopeOf = (search: Search): StationChangeTestScope => ({
  mode: search.budget.agentRuns ? 'search' : 'test',
  searchedTasks: search.split.searched.length,
  heldOutTasks: search.split.heldOut.length,
  iterations: search.budget.iterations,
});

// It keeps the mode it was asked in, whatever the search it joined runs as.
const joinedAt = (
  search: Search,
  request: StationChangeTestRequest,
  iteration: number,
): StationChangeTestOutcome => ({
  outcome: 'joined',
  ...scopeOf(search),
  mode: request.mode,
  iteration,
});

export class StationChangeTests {
  constructor(
    private readonly lines: LinesPort,
    private readonly configs: StationConfigs,
    private readonly people: PeoplePort,
    private readonly schedules: StationSearchScheduleRepository,
    private readonly sets: ReplaySetRepository,
    private readonly searches: SearchRepository,
    private readonly candidates: CandidateRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly refreshing: RefreshReplaySets,
    private readonly readiness: CheckSearchReadiness,
    private readonly starting: StartSearch,
    private readonly months: SearchMonths,
    private readonly snapshots: LiveCandidates,
    private readonly steps: PendingSearchSteps,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly drifts: StationSourceDrifts,
    private readonly cancelling: CancelSearch,
    private readonly usage: SetUsage,
    private readonly models: HarnessModelsPort,
    private readonly logger: LoggerPort,
  ) {}

  // The fingerprints of the station's live config, which a request is tested against, with and without its judge; null while it has none.
  async liveFingerprints(
    lineId: LineId,
    stationId: StationId,
  ): Promise<{
    readonly fingerprint: StationFingerprint;
    readonly agentFingerprint: StationFingerprint;
  } | null> {
    const live = await this.configs.live(lineId, stationId);

    return live
      ? {
          fingerprint: live.fingerprint,
          agentFingerprint: live.agentFingerprint,
        }
      : null;
  }

  async request(
    request: StationChangeTestRequest,
  ): Promise<StationChangeTestOutcome> {
    try {
      return await this.answered(request);
    } catch (error) {
      // The station left the line while the search was starting.
      if (
        error instanceof ReplaySetStationGoneError ||
        error instanceof UnknownStationError
      ) {
        return this.refused('station-gone');
      }
      throw error;
    }
  }

  private async answered(
    request: StationChangeTestRequest,
    attempt = 1,
  ): Promise<StationChangeTestOutcome> {
    const lineId = request.lineId;
    const stationId = request.stationId;
    const station = await this.lines.station(lineId, stationId);

    if (
      !station?.workspaceId.equals(request.workspaceId) ||
      !station.teamId.equals(request.teamId)
    ) {
      return this.refused('station-gone');
    }
    if (!(await this.mayStart(request))) {
      return this.refused('may-not-spend');
    }

    const live = await this.configs.live(lineId, stationId);

    if (!live) {
      return this.refused('not-replayable');
    }
    if (!live.search?.enabled) {
      return this.refused('search-off');
    }
    // Read on the live config, not the newest run.
    if (request.pattern?.leavesNothingToRemove(live.block.value) === true) {
      return this.refused('pattern-parts-removed');
    }

    const active = await this.searches.activeAtStation(stationId);
    const givesWay = request.pattern ? active?.givesWayToPattern : null;

    if (givesWay === 'once-calibrated') {
      return this.refused('calibrating');
    }
    if (active && givesWay !== 'now') {
      return this.orJoined(
        await this.joinedOrEarlier(active, request, station, live.search),
        request,
        station,
        live.search,
      );
    }

    const checked = await this.checked(
      request,
      live,
      station,
      live.search.keep,
    );

    if (!checked.ok) {
      return checked.outcome;
    }

    return this.orJoined(
      await this.started(
        request,
        live,
        station,
        'ask' in checked
          ? { ask: checked.ask }
          : { proposal: checked.proposal },
        active && { search: active, attempt },
      ),
      request,
      station,
      live.search,
    );
  }

  // Who may start a search is who may stop one, asked at each request: a chat outlives its person's place on the team.
  private async mayStart(request: StationChangeTestRequest): Promise<boolean> {
    if (!request.requester) {
      return true;
    }

    const membership = await this.people.membershipOn(
      request.teamId,
      PersonPrincipal.of(request.requester),
    );

    return membership?.mayPlan ?? false;
  }

  // The last request of the day or room of the month may have gone to a search that starts at this moment: this request then joins it, or is the one that started it. It never starts one itself.
  private async orJoined(
    outcome: StationChangeTestOutcome,
    request: StationChangeTestRequest,
    station: StationView,
    policy: SearchPolicy,
  ): Promise<StationChangeTestOutcome> {
    let latest = outcome;

    for (let look = 1; isSpent(latest) && look <= LOOKS; look += 1) {
      if (look > 1) {
        await this.clock.sleep((look - 1) * LOOK_PAUSE_MS);
      }

      const active = await this.searches.activeAtStation(request.stationId);

      if (active && !(request.pattern && active.givesWayToPattern)) {
        latest = await this.joinedOrEarlier(active, request, station, policy);
      }
    }

    return latest;
  }

  // A search that went on to its next iteration while the request joined takes it into that one.
  private async joinedOrEarlier(
    active: Search,
    request: StationChangeTestRequest,
    station: StationView,
    policy: SearchPolicy,
  ): Promise<StationChangeTestOutcome> {
    let search: Search | null = active;

    for (
      let attempt = 1;
      search?.holdsStation && attempt <= JOIN_ATTEMPTS;
      attempt += 1
    ) {
      const answer = await this.joinedOnce(search, request, station, policy);

      if (answer !== 'moved-on') {
        return answer;
      }

      search = await this.searches.find(active.id);
    }

    return this.refused('search-running');
  }

  private async joinedOnce(
    active: Search,
    request: StationChangeTestRequest,
    station: StationView,
    policy: SearchPolicy,
  ): Promise<StationChangeTestOutcome | 'moved-on'> {
    const seed = firstOf(
      await this.candidates.findMany([active.seed.candidateId]),
    );

    if (!seed) {
      return this.refused('station-gone');
    }

    const checked = await this.checked(request, seed, station, active.keep);

    if (!checked.ok) {
      return checked.outcome;
    }
    if ('ask' in checked) {
      return (
        this.earlierAsk(active, request, checked.ask) ??
        (request.pattern
          ? this.refused('search-running', { needsOwnSearch: true })
          : this.asked(active, request, checked.ask, policy))
      );
    }

    const { proposal } = checked;

    return (
      (await this.earlierAnswer(active, request, proposal)) ??
      (request.pattern
        ? this.refused('search-running', { needsOwnSearch: true })
        : this.joined(active, request, proposal, policy))
    );
  }

  private async started(
    request: StationChangeTestRequest,
    live: LiveConfig,
    station: StationView,
    opening: { readonly proposal: Proposal } | { readonly ask: Ask },
    // A scheduled search that gives the station to this pattern's search.
    replacing: {
      readonly search: Search;
      readonly attempt: number;
    } | null,
  ): Promise<StationChangeTestOutcome> {
    const stationId = request.stationId;
    const schedule = await this.schedules.ofStation(stationId);
    const set = schedule && (await this.sets.find(schedule.setId));
    const policy = live.search;
    const now = this.clock.now();

    if (!policy || !schedule || !set) {
      return this.refused('no-replay-set');
    }
    if (set.isAtGoneStation) {
      return this.refused('station-gone');
    }

    const pattern = request.pattern ?? null;
    const byPerson = 'proposal' in opening && pattern !== null;
    const proven =
      pattern &&
      requestedAimOf(pattern, byPerson ? 'person' : 'spotlight', {
        needed: policy.gateTasks,
        waitDays: policy.gateWaitDays,
      }).keeping(policy.keep);
    const stepped =
      proven?.mayStepDown({
        askedBySpotlight: 'ask' in opening,
        agentless: request.mode === 'test',
        keep: policy.keep,
      }) === true
        ? await this.ladderOf(proven, live, request)
        : proven;
    let aim =
      stepped?.quiet === true && !byPerson
        ? await this.quietAimOf(stepped, {
            set,
            schedule,
            policy,
            live,
            request,
          })
        : stepped;
    const refusal = requestRefusalOf({
      resultPending: await resultPendingAt(
        stationId,
        this.searches,
        this.pullRequests,
      ),
      pullRequestOpen: await this.pullRequests.openAtStation(stationId),
      // Proposing one change for a canary takes none of the day's requests, which pay for replay searches.
      takesRequest:
        aim?.provesOnCanary === true ||
        schedule.takesRequestOn(now, policy.requestsPerDay),
    });

    if (refusal) {
      return this.refused(refusal, {
        ...this.limitOf(
          policy.requestsPerDay,
          schedule.requestsResetAfter(now),
        ),
        revert:
          refusal === 'pull-request-open'
            ? await this.pendingRevertAt(stationId)
            : null,
      });
    }

    const drifted = await this.refusedForSource(request);

    if (drifted) {
      return drifted;
    }

    const givingWay = replacing?.search ?? null;
    const checkedFor = async (refresh: SetRefresh) =>
      this.readyFor({
        set,
        schedule,
        policy,
        live,
        request,
        aim,
        refresh,
        month: await this.monthRoomOf(request.lineId, policy, poolOf(aim)),
        givingWay,
      });
    // Where replays do not track live work, Spotlight's low-risk change goes on to a canary of live work, which proves it instead (R11-P2-61).
    const readyFor = async (refresh: SetRefresh) => {
      const checked = await checkedFor(refresh);
      const untrusted =
        'outcome' in checked && checked.outcome.outcome === 'refused'
          ? aimPastUntrustedReplays({
              aim,
              refusal: checked.outcome.code,
              byPerson,
            })
          : null;

      if (untrusted) {
        aim = untrusted;

        return checkedFor(refresh);
      }

      return checked;
    };

    const openingAim = aim;
    // Proposing for a canary replays none of the pattern's tasks, so the set takes none in.
    const patternTasks =
      openingAim && !openingAim.provesOnCanary ? openingAim.tasks : [];
    const decided = async (freshness: ReferenceFreshness) => {
      aim = openingAim;

      const refresh = await this.refreshed(
        set.id,
        patternTasks,
        givingWay?.id ?? null,
        freshness,
      );
      let checked = await readyFor(refresh);

      // A quiet station's pattern whose tasks the set could not take in or pay for is proposed for a canary, as before its seed could class it.
      if (
        'outcome' in checked &&
        checked.outcome.outcome === 'refused' &&
        SET_REFUSALS.has(checked.outcome.code) &&
        aim?.quiet === true &&
        !aim.provesOnCanary &&
        !byPerson
      ) {
        aim = aim.forCanary();
        checked = await readyFor(refresh);
      }

      return { refresh, checked };
    };
    // Most asks are refused, and a sweep asks once for each pattern, so what the last minutes found is enough to refuse one. It is not saved: a set in use later stays as pinned, and a search may start on it.
    const first = await decided('recent');

    if ('outcome' in first.checked) {
      if (
        !givingWay &&
        first.refresh.kind === 'unsaved' &&
        !first.refresh.set.holdsSameRunsAs(set)
      ) {
        await this.keptForLater(set.id, patternTasks, now);
      }

      return first.checked.outcome;
    }

    // A search that starts pays for its replays: it goes by what was read since it was asked for.
    const { refresh, checked } = await decided({ since: now });

    if ('outcome' in checked) {
      return checked.outcome;
    }

    const { ready } = checked;

    const candidate =
      'proposal' in opening
        ? this.candidateOf(ready.id, ready.set.station, opening.proposal, 1)
        : null;

    try {
      const split = await this.starting.begin({
        id: ready.id,
        set: ready.set,
        agent: ready.agent,
        budget: ready.budget,
        calibrates: ready.calibrates,
        objective: ready.objective,
        aim,
        control: ready.control,
        trigger: 'request',
        policy,
        requested:
          candidate && 'proposal' in opening
            ? {
                candidate,
                request: this.requestOf(candidate, opening.proposal),
              }
            : null,
        asked: 'ask' in opening ? this.searchAskOf(opening.ask, 1) : null,
        replaces: givingWay && {
          id: givingWay.id,
          refreshed: refresh.kind === 'unsaved' ? refresh.set : null,
        },
      });

      if (givingWay) {
        await this.stoppedAtOnce(givingWay);
      }

      return {
        outcome: 'started',
        mode: request.mode,
        searchedTasks: split.searched.length,
        heldOutTasks: split.heldOut.length,
        iterations: ready.budget.iterations,
      };
    } catch (error) {
      // The scheduled search ended by itself, a person stopped it, or another request took its place, which may be this one sent twice: what is there now is looked at as for any request.
      if (error instanceof StationMovedOnError && replacing) {
        return replacing.attempt < REPLACE_ATTEMPTS
          ? this.answered(request, replacing.attempt + 1)
          : this.refused('search-running', { keptChanging: true });
      }

      return this.afterFailedStart(error, request, station, policy, givingWay);
    }
  }

  // What a refused ask found for the set stays in it, read since the ask: a calibration, a later ask and people find it there, and the starting points of its runs are held.
  private async keptForLater(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[],
    askedAt: Date,
  ): Promise<void> {
    try {
      await this.refreshing.refreshBefore(setId, patternTasks, {
        since: askedAt,
      });
    } catch (error) {
      this.logger.warn(
        { setId: setId.value, error },
        'A replay set could not take in what a refused request found for it. Spotlight looks again at its next refresh.',
      );
    }
  }

  // Its replays stop here already, rather than only after its event, which stops those that started since. The new search runs by now, whether this works or not.
  private async stoppedAtOnce(replaced: Search): Promise<void> {
    try {
      await this.cancelling.cancelled(
        replaced.activeRun,
        replaced.unendedReplays,
      );
    } catch (error) {
      this.logger.warn(
        { err: error, searchId: replaced.id.value },
        'What a replaced search still ran could not be stopped at once. It is stopped again as the search ended.',
      );
    }
  }

  private async keptOfMonth(
    scheduled: Search | null,
    lineId: LineId,
    policy: SearchPolicy,
  ): Promise<Money | null> {
    return (
      scheduled &&
      this.months.heldUntilEnded(
        lineId,
        scheduled.id,
        policy.currency,
        this.clock.now(),
      )
    );
  }

  private async afterFailedStart(
    error: unknown,
    request: StationChangeTestRequest,
    station: StationView,
    policy: SearchPolicy,
    givingWay: Search | null,
  ): Promise<StationChangeTestOutcome> {
    if (error instanceof MonthlyCeilingReachedError) {
      const month = await this.monthRoomOf(request.lineId, policy, error.pool);

      return this.refused('monthly-ceiling', {
        month: {
          ...month,
          committed: error.committed,
          ceiling: error.ceiling,
          planned: error.planned,
          awaitsVerdicts: error.fitsOnceJudged,
        },
        scheduledKeeps: await this.keptOfMonth(
          givingWay,
          request.lineId,
          policy,
        ),
        revert: await this.pendingRevertAt(station.stationId),
      });
    }
    if (error instanceof RequestLimitReachedError) {
      return this.refused(
        'request-limit',
        this.limitOf(error.limit, error.resetsAt),
      );
    }
    if (error instanceof UnsearchableRequestError) {
      return invalid(error.problems);
    }
    if (!(error instanceof SearchInProgressError)) {
      throw error;
    }

    const active = await this.searches.activeAtStation(request.stationId);

    return active
      ? this.joinedOrEarlier(active, request, station, policy)
      : this.refused('search-running', { keptChanging: true });
  }

  // A pick that could not land on the declared source as tested is not worth searching for. Whether this very change can be written there is not asked: whoever wants it tested can write it by hand.
  private async refusedForSource({
    lineId,
    stationId,
  }: StationChangeTestRequest): Promise<StationChangeTestOutcome | null> {
    const drift = await this.drifts.of(lineId, stationId);

    return drift.kind === 'drifted' || drift.kind === 'unwritable'
      ? this.refused('source-drifted', { drift })
      : null;
  }

  private async joined(
    seen: Search,
    request: StationChangeTestRequest,
    proposal: Proposal,
    policy: SearchPolicy,
  ): Promise<StationChangeTestOutcome | 'moved-on'> {
    if (!seen.takesRequests) {
      return this.refused('search-running');
    }

    const drifted = await this.refusedForSource(request);

    if (drifted) {
      return drifted;
    }

    const stationId = request.stationId;
    const iteration = seen.requestIteration;
    const candidate = this.candidateOf(
      seen.id,
      seen.station,
      proposal,
      iteration,
    );
    const step = {
      kind: 'join' as const,
      searchId: seen.id,
      request: candidate.id,
    };
    const refused = await this.requestCounted(
      stationId,
      seen,
      candidate.id,
      this.clock.now(),
      policy.requestsPerDay,
    );

    if (refused) {
      return refused;
    }

    try {
      await this.snapshots.kept(candidate);

      const outcome = await this.transaction.inTransaction(async () => {
        const search = await this.searches.locked(seen.id);
        // The same request, sent twice at once, may have joined meanwhile.
        const earlier = search?.holdsStation
          ? await this.earlierAnswer(search, request, proposal)
          : null;

        if (earlier) {
          return { took: false, answer: earlier };
        }
        if (!search?.takesRequests) {
          return { took: false, answer: this.refused('search-running') };
        }
        if (search.requestIteration !== iteration) {
          return { took: false, answer: 'moved-on' as const };
        }

        await this.searches.save(
          search.request(this.requestOf(candidate, proposal)),
        );

        return { took: true, answer: joinedAt(search, request, iteration) };
      });

      if (outcome.took) {
        await this.steps.confirmed(stationId, step);
      } else {
        await this.steps.abandoned(stationId, step, [candidate.id]);
      }

      return outcome.answer;
    } catch (error) {
      await this.steps.abandoned(stationId, step, [candidate.id]);

      if (error instanceof SearchCandidateNameTakenError) {
        return invalid([nameProblem(NAME_TAKEN)]);
      }
      if (error instanceof SearchTakesNoRequestsError) {
        return this.refused('search-running');
      }
      throw error;
    }
  }

  private async asked(
    seen: Search,
    request: StationChangeTestRequest,
    ask: Ask,
    policy: SearchPolicy,
  ): Promise<StationChangeTestOutcome | 'moved-on'> {
    if (!seen.takesAsks) {
      return this.refused('search-running');
    }

    const drifted = await this.refusedForSource(request);

    if (drifted) {
      return drifted;
    }

    const stationId = request.stationId;
    const asking = this.searchAskOf(ask, seen.askIteration);
    const step = {
      kind: 'join' as const,
      searchId: seen.id,
      request: asking.id,
    };
    const refused = await this.requestCounted(
      stationId,
      seen,
      asking.id,
      this.clock.now(),
      policy.requestsPerDay,
    );

    if (refused) {
      return refused;
    }

    try {
      const outcome = await this.transaction.inTransaction(async () => {
        const search = await this.searches.locked(seen.id);
        const earlier = search?.holdsStation
          ? this.earlierAsk(search, request, ask)
          : null;

        if (earlier) {
          return { took: false, answer: earlier };
        }
        if (!search?.takesAsks) {
          return { took: false, answer: this.refused('search-running') };
        }
        if (search.askIteration !== asking.from) {
          return { took: false, answer: 'moved-on' as const };
        }

        await this.searches.save(search.ask(asking));

        return { took: true, answer: joinedAt(search, request, asking.from) };
      });

      if (outcome.took) {
        await this.steps.confirmed(stationId, step);
      } else {
        await this.steps.abandoned(stationId, step, []);
      }

      return outcome.answer;
    } catch (error) {
      await this.steps.abandoned(stationId, step, []);

      if (error instanceof SearchCandidateNameTakenError) {
        return invalid([nameProblem(NAME_TAKEN)]);
      }
      if (error instanceof SearchTakesNoRequestsError) {
        return this.refused('search-running');
      }
      throw error;
    }
  }

  private earlierAsk(
    search: Search,
    request: StationChangeTestRequest,
    ask: Ask,
  ): StationChangeTestOutcome | null {
    const earlier = search.earlierAsk(
      ask.requester,
      ask.name,
      request.pattern ?? null,
    );

    if (!earlier) {
      return null;
    }

    return search.openingRequest?.equals(earlier.id)
      ? { outcome: 'started', ...scopeOf(search) }
      : joinedAt(search, request, earlier.from);
  }

  private requestCounted(
    stationId: StationId,
    search: Search,
    request: CandidateId,
    at: Date,
    requestsPerDay: number,
  ): Promise<StationChangeTestOutcome | null> {
    return this.transaction.inTransaction(async () => {
      const schedule = await this.schedules.locked(stationId);
      // Read once the schedule is locked: a request that joined since is on the search by then, and one that joins now is on the schedule.
      const latest = (await this.searches.find(search.id)) ?? search;
      const ofSearch = (each: CandidateId) => latest.holdsRequest(each);

      if (!schedule) {
        return this.refused('no-replay-set');
      }
      if (!schedule.takesJoinOn(at, requestsPerDay, search.id, ofSearch)) {
        return this.refused(
          'request-limit',
          this.limitOf(requestsPerDay, schedule.requestsResetAfter(at)),
        );
      }

      await this.schedules.save(
        schedule.requested({
          searchId: search.id,
          request,
          at,
          requestsPerDay,
          ofSearch,
        }),
      );

      return null;
    });
  }

  private async earlierAnswer(
    search: Search,
    request: StationChangeTestRequest,
    proposal: Proposal,
  ): Promise<StationChangeTestOutcome | null> {
    const candidates = await this.candidates.findMany(
      search.earlierRequests(
        proposal.requester,
        proposal.name,
        request.pattern ?? null,
      ),
    );
    const earlier = candidates.find((each) =>
      each.fingerprint.equals(proposal.validated.fingerprint),
    );

    if (!earlier) {
      return null;
    }

    return search.openingRequest?.equals(earlier.id)
      ? { outcome: 'started', ...scopeOf(search) }
      : joinedAt(
          search,
          request,
          earlier.search?.iteration ?? search.requestIteration,
        );
  }

  private async checked(
    request: StationChangeTestRequest,
    seed: SearchSeedConfig,
    station: StationView,
    keep: readonly SearchableField[],
  ): Promise<Checked> {
    const teamKey = await this.people.teamKey(request.teamId);
    const validated = await this.configs.validate(
      request.lineId,
      request.stationId,
      isBlock(request.fields)
        ? inTheFormOf(seed.block, seed.block.overlaidWith(request.fields))
        : request.fields,
    );
    const address = nonEmpty(teamKey)
      ? StationPath.of(teamKey, station.lineKey, station.key)
      : null;

    if (!validated || !address) {
      return { ok: false, outcome: this.refused('station-gone') };
    }

    const proposal = searchedRequestOf({
      mode: request.mode,
      name: request.name,
      hypothesis: request.hypothesis,
      seed,
      proposed: validated,
      askedAbout: [],
      requester: request.requester,
      keep,
    });

    if (!proposal.ok) {
      return { ok: false, outcome: invalid(proposal.problems) };
    }
    if (proposal.kind === 'ask') {
      return {
        ok: true,
        ask: {
          name: proposal.name,
          hypothesis: proposal.hypothesis,
          requester: proposal.requester,
        },
      };
    }
    if (!validated.ok) {
      return { ok: false, outcome: invalid(validated.problems) };
    }

    return {
      ok: true,
      proposal: {
        name: proposal.name,
        hypothesis: proposal.hypothesis,
        hiding: proposal.hiding,
        validated,
        address,
        requester: proposal.requester,
      },
    };
  }

  private searchAskOf(ask: Ask, from: number): SearchAsk {
    return SearchAsk.of({
      id: CandidateId.of(this.ids.generate()),
      name: ask.name,
      hypothesis: ask.hypothesis,
      requestedBy: ask.requester,
      from,
    });
  }

  private candidateOf(
    searchId: SearchId,
    station: ReplayedStation,
    proposal: Proposal,
    iteration: number,
  ): Candidate {
    const { validated } = proposal;

    return Candidate.fromSearch({
      id: CandidateId.of(this.ids.generate()),
      station,
      address: proposal.address,
      name: proposal.name.value,
      block: validated.block,
      fingerprint: validated.fingerprint,
      hashes: validated.hashes,
      scoring: validated.scoring,
      changedFrom: validated.changedFrom,
      search: {
        searchId,
        iteration,
        hypothesis: proposal.hypothesis,
        hiding: proposal.hiding,
      },
      at: this.clock.now(),
    });
  }

  private requestOf(candidate: Candidate, proposal: Proposal): SearchRequest {
    return SearchRequest.of({
      candidateId: candidate.id,
      name: proposal.name,
      requestedBy: proposal.requester,
    });
  }

  // What the pool it spends from committed this month; readiness alone answers whether the search's smallest plan fits it (searchBudgetOf).
  private async monthRoomOf(
    lineId: LineId,
    policy: SearchPolicy,
    pool: SpendPool,
  ): Promise<MonthRoom> {
    const { ceilings, tally } = await this.months.of(
      lineId,
      policy,
      this.clock.now(),
    );

    return {
      pool,
      committed: tally[pool],
      ceiling: ceilings[pool],
      planned: policy.ceiling,
      sizedFrom: ceilings.sizedFrom,
      canaryMonth: ceilings.canaryMonth,
    };
  }

  // At a quiet station the seed first classes the pattern, as a replay search would; where none could start, a change is proposed for a canary as before.
  private async quietAimOf(
    quiet: PatternAim,
    input: Omit<ReadinessAsk, 'aim'>,
  ): Promise<PatternAim> {
    const opens =
      input.schedule.takesRequestOn(
        this.clock.now(),
        input.policy.requestsPerDay,
      ) &&
      'ready' in
        (await this.readyFor({
          ...input,
          aim: quiet,
          refresh: { kind: 'before' },
          month: await this.monthRoomOf(
            input.request.lineId,
            input.policy,
            'search',
          ),
          givingWay: null,
        }));

    return opens ? quiet : quiet.forCanary();
  }

  private limitOf(perDay: number, resetsAt: Date): RefusalDetail {
    return { requestLimit: { perDay, resetsAt } };
  }

  // The cheaper models the station's harness runs, read from Runners (R11-P2-75).
  private async ladderOf(
    aim: PatternAim,
    live: LiveConfig,
    request: StationChangeTestRequest,
  ): Promise<PatternAim> {
    const { model, harness } = live.block.value;

    return aim.climbingDownFrom(
      model,
      typeof harness === 'string'
        ? await this.models.of(request.workspaceId, harness)
        : [],
    );
  }

  private readinessOf(
    input: ReadinessAsk & { readonly refresh: SetRefresh },
  ): Promise<SearchReadiness> {
    const { aim } = input;

    return this.readiness.check({
      set: input.set,
      schedule: input.schedule,
      policy: input.policy,
      stationAgent: input.live.agent,
      iterations: aim?.searchesInOneIteration ? 1 : input.policy.iterations,
      perIteration: aim?.ladderCandidates ?? null,
      agentless: input.request.mode === 'test',
      aim,
      refreshed: input.refresh.kind === 'unsaved' ? input.refresh.set : null,
    });
  }

  // A pattern search must first replay the pattern's tasks in pairs: refused when the set holds none, or the seed's share of the ceiling cannot pay for them.
  private async readyFor(
    input: ReadinessAsk & {
      readonly refresh: SetRefresh;
      readonly month: MonthRoom;
      readonly givingWay: Search | null;
    },
  ): Promise<
    | { readonly ready: Extract<SearchReadiness, { kind: 'go' }> }
    | { readonly outcome: StationChangeTestOutcome }
  > {
    const { aim } = input;
    const ready = await this.readinessOf(input);

    if (ready.kind === 'skip') {
      return {
        outcome: this.refused(ready.reason, {
          ...ready,
          month: ready.month ?? input.month,
          scheduledKeeps:
            ready.reason === 'monthly-ceiling'
              ? await this.keptOfMonth(
                  input.givingWay,
                  input.request.lineId,
                  input.policy,
                )
              : null,
          // A search still needed after a person closed the revert points back to it (R11-P3-45).
          revert:
            ready.reason === 'monthly-ceiling'
              ? await this.pendingRevertAt(input.request.stationId)
              : null,
        }),
      };
    }

    // Proposing for a canary replays none of the pattern's tasks, so neither their presence nor their cost holds it back.
    const patternRefusal =
      aim && !aim.provesOnCanary
        ? await this.patternRefusalOf(aim, ready, input.refresh)
        : null;

    return patternRefusal ? { outcome: patternRefusal } : { ready };
  }

  private async patternRefusalOf(
    aim: PatternAim,
    ready: Extract<SearchReadiness, { kind: 'go' }>,
    refresh: SetRefresh,
  ): Promise<StationChangeTestOutcome | null> {
    const tasks = ready.set.entries.filter((each) =>
      aim.isPatternTask(each.taskId),
    ).length;

    if (tasks === 0) {
      if (refresh.kind === 'before') {
        return null;
      }

      if (refresh.kind === 'held') {
        return this.refused('replay-set-in-use', { holder: refresh.holder });
      }

      const lack = patternTasksLackOf({
        replayable: await this.refreshing.replayableTasks(
          ready.set.id,
          aim.tasks,
        ),
        refreshed: refresh.kind !== 'not-refreshed',
      });

      return lack === 'not-refreshed'
        ? this.refused('search-running', { keptChanging: true })
        : this.refused(`pattern-tasks-${lack}`);
    }

    const ceiling = ready.budget.splitCeiling(
      ready.split,
      ready.calibrates,
    ).seedReplay;
    const price = await this.readiness.livePriceOf(ready.set, ceiling.currency);
    const perRun = price?.kind === 'priced' ? price.perRun : null;
    const runs = patternSeedRuns(tasks, ready.budget.seedRepeats);
    const needed = perRun && perRun.scaled(runs, 1);
    const searchCeiling =
      needed &&
      patternSearchCeiling({
        budget: ready.budget,
        split: ready.split,
        calibrates: ready.calibrates,
        price,
        claimMarks: aim.claimMarksPerRun,
        cost: needed,
      });

    return perRun && needed && searchCeiling
      ? this.refused('pattern-unaffordable', {
          patternCost: {
            tasks,
            runs,
            perRun,
            needed,
            judging: patternSeedJudging(
              price?.kind === 'priced' ? price.judging : null,
              runs,
              ready.calibrates,
              tasks,
              aim.claimMarksPerRun,
            ),
            ceiling,
            searchCeiling,
            searchCeilingNow: ready.budget.ceiling,
          },
        })
      : null;
  }

  // A set in use takes no pattern tasks in, which matters only when the tasks ran. A holder may let go between the refresh and the question who holds it: the set is then refreshed again.
  private async refreshed(
    setId: ReplaySetId,
    patternTasks: readonly TaskId[],
    // A scheduled search that still holds the set, and lets go of it only as the new one starts.
    givingWay: SearchId | null,
    freshness: ReferenceFreshness,
  ): Promise<SetRefresh> {
    const once = async (): Promise<SetRefresh | null> => {
      if (freshness === 'recent' || givingWay) {
        const set = await this.refreshing.asRefreshed(
          setId,
          patternTasks,
          givingWay,
          freshness,
        );

        return set && { kind: 'unsaved', set };
      }

      return (await this.refreshing.refreshBefore(
        setId,
        patternTasks,
        freshness,
      ))
        ? { kind: 'refreshed' }
        : null;
    };
    const refreshed = await once();

    if (refreshed) {
      return refreshed;
    }
    if (patternTasks.length === 0) {
      return { kind: 'not-refreshed' };
    }

    const holder = await this.usage.holderOf(setId, givingWay);

    if (holder) {
      return (await this.refreshing.ranPatternTasks(setId, patternTasks))
        ? { kind: 'held', holder }
        : { kind: 'not-refreshed' };
    }

    return (await once()) ?? { kind: 'not-refreshed' };
  }

  // Spotlight's revert of a worse pick, which a refused search points to (R11-P3-45).
  private async pendingRevertAt(
    stationId: StationId,
  ): Promise<PendingRevert | null> {
    const reverts = await this.pullRequests.revertsAt(stationId);
    const revert = pendingRevertOf(
      reverts,
      await this.pullRequests.findMany(
        reverts.flatMap((each) => (each.reverts ? [each.reverts] : [])),
      ),
    );

    return revert && { open: revert.isOpen, url: revert.url?.value ?? null };
  }

  private refused(
    refusal: StationChangeRefusal,
    detail?: RefusalDetail,
  ): StationChangeTestOutcome {
    return {
      outcome: 'refused',
      code: refusal,
      reason: stationChangeRefusalReason(
        refusal,
        nextMonthStartOf(this.clock.now()),
        detail,
      ),
    };
  }
}
