import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchDeleted } from '@replays/domain/events/search-deleted.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import { SearchHoldingOutRequested } from '@replays/domain/events/search-holding-out-requested.event';
import { SearchIterationRequested } from '@replays/domain/events/search-iteration-requested.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { SearchStarted } from '@replays/domain/events/search-started.event';
import { SearchStopRequested } from '@replays/domain/events/search-stop-requested.event';
import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { LiveConfigChangedError } from '@replays/domain/exceptions/live-config-changed.error';
import { NoLeftCandidateError } from '@replays/domain/exceptions/no-left-candidate.error';
import { SearchCandidateNameTakenError } from '@replays/domain/exceptions/search-candidate-name-taken.error';
import { SearchEndedError } from '@replays/domain/exceptions/search-ended.error';
import { SearchIterationClosedError } from '@replays/domain/exceptions/search-iteration-closed.error';
import { SearchNotReflectingError } from '@replays/domain/exceptions/search-not-reflecting.error';
import { SearchProposalsExhaustedError } from '@replays/domain/exceptions/search-proposals-exhausted.error';
import { SearchReflectingError } from '@replays/domain/exceptions/search-reflecting.error';
import { SearchTakesNoRequestsError } from '@replays/domain/exceptions/search-takes-no-requests.error';
import { SearchUnfundedError } from '@replays/domain/exceptions/search-unfunded.error';
import { UnknownSearchTaskError } from '@replays/domain/exceptions/unknown-search-task.error';
import {
  isStillSearching,
  SEARCH_LIFECYCLE,
  type SearchEndEvent,
} from '@replays/domain/lifecycles/search.lifecycle';
import {
  type CalibrationLack,
  ceilingReachedIn,
} from '@replays/domain/services/calibration-lack';
import {
  calibrationCost,
  type PricedRuns,
} from '@replays/domain/services/comparable-sample';
import {
  type LadderRung,
  ladderRungsOf,
  rungPasses,
} from '@replays/domain/services/cost-ladder';
import { everyRepeatBarOf } from '@replays/domain/services/every-repeat-bar';
import { frontierOf } from '@replays/domain/services/frontier';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import {
  type RunShare,
  WHOLE_RUN,
} from '@replays/domain/services/model-price-share';
import {
  heldOutCouldGate,
  pervadesSet,
} from '@replays/domain/services/pattern-gate';
import { patternHeldOutOf } from '@replays/domain/services/pattern-picks';
import type { PatternDrop } from '@replays/domain/services/pattern-recurrence';
import type { ReplayCharge } from '@replays/domain/services/replay-charge';
import { poolOf, type SpendPool } from '@replays/domain/services/search-month';
import { routedPickOf } from '@replays/domain/services/search-picks';
import { isCheaper, rankedOf } from '@replays/domain/services/search-ranking';
import type { SearchScores } from '@replays/domain/services/search-scores';
import {
  calibratingSeedOrderOf,
  replayOrderOf,
} from '@replays/domain/services/seed-order';
import {
  type WaitedLive,
  waitedPickOf,
} from '@replays/domain/services/waiting-picks';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import type { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type {
  PatternAim,
  PatternReproduction,
} from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import type { ReflectionResult } from '@replays/domain/value-objects/reflection-result';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import type { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import type {
  SearchBudget,
  SearchCeilingSplit,
} from '@replays/domain/value-objects/search-budget.vo';
import {
  GATE_REPEATS,
  type GateStop,
  type GateTask,
  SearchGate,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import {
  SearchIteration,
  type AgentIterationKind,
} from '@replays/domain/value-objects/search-iteration.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type {
  RepickFailure,
  SearchPick,
  SearchPickDecline,
} from '@replays/domain/value-objects/search-pick';
import { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import type { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { SearchStartDetail } from '@replays/domain/value-objects/search-start-detail.vo';
import type { SearchState } from '@replays/domain/value-objects/search-state';
import {
  isWantedNoMore,
  leavesSeedMeasuring,
  type SearchCourseStopReason,
  type SearchCutShort,
  type SearchStopReason,
} from '@replays/domain/value-objects/search-stop-reason';
import type { SearchTrigger } from '@replays/domain/value-objects/search-trigger';
import type { SeedCandidate } from '@replays/domain/value-objects/seed-candidate.vo';
import type { SetSnapshot } from '@replays/domain/value-objects/set-snapshot.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const STALLED_AFTER = 2;

// How long Spotlight tries to make a waiting pick again, while each try fails, before it ends it: longer than a host outage (R11-P1-105).
const REPICK_FAILING_MS = 3 * 24 * 60 * 60 * 1000;
// The same, while each error clears by itself, as signals not read yet: longer, but a station that waits for it still gets an end.
const REPICK_CLEARING_MS = 14 * 24 * 60 * 60 * 1000;
// A longer gap between two failed tries than the hourly passes leave: nothing was tried in between, so the tries count from the start again.
const REPICK_GAP_MS = 2 * 60 * 60 * 1000;

// The failed tries to make a waiting pick again, with one more at `at`.
const repickFailureOf = (
  before: RepickFailure | undefined,
  at: Date,
  lasting: boolean,
): RepickFailure => {
  const kept =
    before !== undefined &&
    at.getTime() - before.last.getTime() <= REPICK_GAP_MS
      ? before
      : undefined;
  const lastingSince = kept?.lastingSince ?? (lasting ? at : undefined);

  return {
    since: kept?.since ?? at,
    ...(lastingSince === undefined ? {} : { lastingSince }),
    last: at,
  };
};

const REFLECTION_AND_ONE_MORE = 2;

const microsOf = (money: Money): number => Math.round(money.amount * 1_000_000);

export interface SearchSeed {
  readonly candidateId: CandidateId;
  readonly fingerprint: StationFingerprint;
  readonly replay: SearchReplay;
  // What the reading the seed left lacked, when it stopped the search; absent on one that did not, or stopped before Spotlight kept it.
  readonly calibrationLack?: CalibrationLack | null;
}

export interface HeldOutReplay {
  readonly candidateId: CandidateId;
  readonly replay: SearchReplay;
}

export interface SearchReplayTerms {
  readonly replayId: ReplayId;
  readonly candidateId: CandidateId;
  readonly baseline: boolean;
  readonly calibration: boolean;
  readonly ceiling: Money;
  readonly unpricedRate: Money;
  readonly repeats: number;
  readonly runSubset: readonly RunId[] | null;
  readonly pairwiseReferenceId: ReplayId | null;
}

export interface RunEnding {
  readonly failed: boolean;
  readonly started: boolean;
}

export interface CauseInput {
  readonly taskId: TaskId;
  readonly cause: unknown;
  readonly evidence: unknown;
  readonly suggestion: unknown;
}

interface AcceptedProposal {
  readonly candidateId: CandidateId;
  readonly name: CandidateName;
  readonly replayId: ReplayId;
}

interface StillSearching {
  readonly requests: readonly SearchRequest[];
}

interface SearchStopped {
  readonly stopReason: SearchStopReason;
  readonly heldOut: readonly HeldOutReplay[];
  readonly dropped: readonly SearchRequest[];
}

interface SearchEnd extends SearchStopped {
  readonly endedAt: Date;
}

export type SearchStage = StateOf<
  SearchState,
  {
    seeding: StillSearching;
    searching: StillSearching;
    'holding-out': SearchStopped;
    waiting: SearchStopped;
    finished: SearchEnd & { readonly pick: SearchPick | null };
    stopped: SearchEnd;
  }
>;

interface State {
  readonly id: SearchId;
  readonly station: ReplayedStation;
  readonly setId: ReplaySetId;
  readonly agent: SearchAgent | null;
  readonly budget: SearchBudget;
  readonly objective: SearchObjective;
  // The fields its candidates leave as its starting config has them, fixed as it starts.
  readonly keep: readonly SearchableField[];
  readonly aim: PatternAim | null;
  // Gate (a) on prospective tasks, for a search that proves a pattern's fix by replay.
  readonly gate: SearchGate | null;
  readonly split: HeldOutSplit;
  readonly calibrates: boolean;
  readonly seed: SearchSeed;
  readonly iterations: readonly SearchIteration[];
  readonly stage: SearchStage;
  readonly asks: readonly SearchAsk[];
  readonly trigger: SearchTrigger;
  readonly startedAt: Date;
  // What judging its runs cost so far, as recorded against it: its ceiling pays for it too (R10-21).
  readonly judged: Money;
  readonly version: number;
}

const requestsOf = (stage: SearchStage): readonly SearchRequest[] =>
  stage.kind === 'seeding' || stage.kind === 'searching' ? stage.requests : [];

const droppedOf = (stage: SearchStage): readonly SearchRequest[] =>
  stage.kind === 'seeding' || stage.kind === 'searching' ? [] : stage.dropped;

const agentFits = (state: {
  readonly agent: SearchAgent | null;
  readonly budget: SearchBudget;
  readonly trigger: SearchTrigger;
}): boolean =>
  (state.agent === null) === !state.budget.agentRuns &&
  (state.agent !== null ||
    (state.trigger === 'request' && state.budget.iterations === 1));

const lastUnwritable = (
  iterations: readonly SearchIteration[],
): string | null => {
  const reasons = iterations.flatMap((each) =>
    each.unwritable === null ? [] : [each.unwritable],
  );

  return itemAt(reasons, reasons.length - 1) ?? null;
};

export class Search extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static start(input: {
    id: SearchId;
    set: SetSnapshot;
    agent: SearchAgent | null;
    budget: SearchBudget;
    objective: SearchObjective;
    keep?: readonly SearchableField[];
    split: HeldOutSplit;
    calibrates: boolean;
    seed: { candidate: SeedCandidate; replayId: ReplayId };
    trigger: SearchTrigger;
    requests: readonly SearchRequest[];
    asks?: readonly SearchAsk[];
    aim?: PatternAim | null;
    gate?: { needed: number; waitDays: number } | null;
    at: Date;
    by: ChangeActor;
  }): Search {
    const { set, seed } = input;
    const asks = input.asks ?? [];
    const keep = input.keep ?? [];
    // A cost ladder tries the rungs its plan funds, nearest the live model (R11-P2-75).
    const aim = input.aim?.fundedBy(input.budget.perIteration) ?? null;
    const gate = input.gate ? SearchGate.of(input.gate) : null;

    if (gate !== null && (aim === null || aim.provesOnCanary)) {
      throw new InvalidSearchError(
        'waits for gate tasks only when it proves a pattern’s fix by replay',
      );
    }
    if (
      gate !== null &&
      input.split.heldOut.some((each) => aim?.isPatternTask(each.taskId)) &&
      !pervadesSet(aim, [...input.split.searched, ...input.split.heldOut])
    ) {
      throw new InvalidSearchError(
        'holds out none of its pattern’s tasks when it gates on new ones, unless the pattern is on nearly every task',
      );
    }

    if ((input.objective === 'pattern') !== (aim !== null)) {
      throw new InvalidSearchError(
        'searches for fewer runs showing a pattern when, and only when, it aims at one',
      );
    }
    // A person's own fix is tested on the pattern's tasks as an agent's would be.
    if (
      aim !== null &&
      (aim.reproduction !== null || asks.length + input.requests.length === 0)
    ) {
      throw new InvalidSearchError(
        'aims at a pattern only for an ask or a person’s requested change, before its seed is replayed',
      );
    }

    if (aim?.stepsDownTheLadder && keep.includes('model')) {
      throw new InvalidSearchError(
        'steps down to cheaper models only when it may change the model',
      );
    }

    set.stillAtItsStation();

    if (
      (input.trigger === 'request') !==
      input.requests.length + asks.length > 0
    ) {
      throw new InvalidSearchError(
        'starts with a requested candidate or ask when, and only when, a person asked for it',
      );
    }
    if (asks.length > 0 && input.agent === null) {
      throw new InvalidSearchError(
        'takes an ask only with a search agent to answer it',
      );
    }
    if (
      asks.some((each) => each.from !== (input.requests.length > 0 ? 2 : 1))
    ) {
      throw new InvalidSearchError(
        'starts with asks for its first agent iteration',
      );
    }
    if (
      [...input.requests, ...asks].some((each, at, all) =>
        all.slice(0, at).some((other) => other.isNamed(each.name)),
      )
    ) {
      throw new InvalidSearchError(
        'starts with requested candidates and asks of different names',
      );
    }
    if (!agentFits(input)) {
      throw new InvalidSearchError(
        'runs without a search agent only to replay one requested iteration',
      );
    }

    if (
      !input.split.covers(
        (aim ? aim.splitOf(set.entries) : set.entries).map(
          (each) => each.runId,
        ),
      )
    ) {
      throw new InvalidSearchError(
        'must split exactly the runs of its replay set',
      );
    }
    if (
      !seed.candidate.isLive ||
      !seed.candidate.isFor(set.station.stationId)
    ) {
      throw new InvalidSearchError(
        'must start from the live config of its replay set’s station',
      );
    }

    input.budget.splitCeiling(input.split, input.calibrates);

    const started = new Search({
      id: input.id,
      station: set.station,
      setId: set.id,
      agent: input.agent,
      budget: input.budget,
      objective: input.objective,
      keep: [...keep],
      aim,
      gate,
      split: input.split,
      calibrates: input.calibrates,
      seed: {
        candidateId: seed.candidate.id,
        fingerprint: seed.candidate.fingerprint,
        replay: SearchReplay.planned(seed.replayId),
      },
      iterations: [],
      stage: { kind: 'seeding', requests: [...input.requests] },
      asks: [...asks],
      trigger: input.trigger,
      startedAt: input.at,
      judged: Money.none(input.budget.ceiling.currency),
      version: 0,
    });

    started.record(
      new SearchStarted(
        input.id,
        set.teamId,
        ConfigurationChange.created(
          started.whatChanged,
          input.by,
          SearchStartDetail.of({
            setId: set.id,
            stationId: set.station.stationId,
            agent: input.agent,
            budget: input.budget,
            objective: input.objective,
            keep,
            heldOutTasks: input.split.heldOutTasks,
          }),
        ),
      ),
    );
    started.record(
      new SearchReplaysPlanned(
        input.id,
        set.workspaceId,
        [seed.replayId],
        set.station.lineId,
      ),
    );

    return started;
  }

  static rehydrate(
    stored: Omit<State, 'gate' | 'judged' | 'keep'> & {
      readonly gate?: SearchGate | null;
      readonly keep?: readonly SearchableField[];
      // What each judging session of its runs cost, as its ledger records it; only spend in the ceiling's currency counts.
      readonly judgeSpends: readonly Money[];
    },
  ): Search {
    const { judgeSpends, ...rest } = stored;
    const { currency } = stored.budget.ceiling;
    const state: State = {
      ...rest,
      gate: stored.gate ?? null,
      keep: stored.keep ?? [],
      judged: judgeSpends
        .filter((each) => each.currency === currency)
        .reduce((sum, each) => sum.plus(each), Money.none(currency)),
    };

    if ((state.objective === 'pattern') !== (state.aim !== null)) {
      throw new InconsistentStateError(
        'search',
        'searches for fewer runs showing a pattern when, and only when, it aims at one',
      );
    }
    if (
      state.gate !== null &&
      (state.aim === null || state.aim.provesOnCanary)
    ) {
      throw new InconsistentStateError(
        'search',
        'waits for gate tasks only when it proves a pattern’s fix by replay',
      );
    }
    if (state.stage.kind === 'waiting' && state.gate?.collects !== true) {
      throw new InconsistentStateError(
        'search',
        'waits only while its frozen gate collects tasks',
      );
    }
    if (state.iterations.some((each, place) => each.number !== place + 1)) {
      throw new InconsistentStateError(
        'search',
        'numbers its iterations one after another from 1',
      );
    }

    if (!agentFits(state)) {
      throw new InconsistentStateError(
        'search',
        'runs without a search agent only to replay one requested iteration',
      );
    }
    if (state.asks.length > 0 && state.agent === null) {
      throw new InconsistentStateError(
        'search',
        'takes an ask only with a search agent to answer it',
      );
    }
    if (
      state.trigger === 'request' &&
      requestsOf(state.stage).length +
        droppedOf(state.stage).length +
        state.asks.length ===
        0 &&
      !state.iterations.some((each) =>
        each.proposals.some((proposal) => proposal.requestedBy !== null),
      )
    ) {
      throw new InconsistentStateError(
        'search',
        'that a person asked for holds the candidate they asked for',
      );
    }

    return new Search({
      ...state,
      iterations: [...state.iterations],
      asks: [...state.asks],
    });
  }

  get id(): SearchId {
    return this.state.id;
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

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get agent(): SearchAgent | null {
    return this.state.agent;
  }

  get budget(): SearchBudget {
    return this.state.budget;
  }

  get objective(): SearchObjective {
    return this.state.objective;
  }

  get keep(): readonly SearchableField[] {
    return this.state.keep;
  }

  get concurrency(): number {
    return this.state.budget.concurrency;
  }

  get aim(): PatternAim | null {
    return this.state.aim;
  }

  // The pattern its replays are scored on: none without an aim, or where a canary proves the change.
  get scoredPattern(): PatternAim | null {
    const { aim } = this.state;

    return aim?.provesOnCanary === false ? aim : null;
  }

  get gate(): SearchGate | null {
    return this.state.gate;
  }

  get isWaiting(): boolean {
    return this.state.stage.kind === 'waiting';
  }

  // A search that waits for gate tasks holds neither its station nor its set, and spends nothing.
  get holdsStation(): boolean {
    return this.isActive && !this.isWaiting;
  }

  get replayConcurrency(): number {
    return this.runsReplays || this.keepsSeed
      ? this.state.budget.concurrency
      : 0;
  }

  private get keepsSeed(): boolean {
    return this.keepsReplay(this.state.seed.replay.replayId);
  }

  // It still runs replays: while it searches, or a finished search's reopened gate.
  get runsReplays(): boolean {
    return this.isActive || this.gatesAgain;
  }

  // It finished, and its reopened gate waits for new tasks or replays them.
  private get gatesAgain(): boolean {
    return (
      this.state.stage.kind === 'finished' &&
      this.state.gate?.isPending === true
    );
  }

  // Why the gate of this finished search was stopped before it could decide; null unless it was.
  get gateStoppedFor(): GateStop | null {
    return this.state.gate?.stoppedFor ?? null;
  }

  // What a waiting search keeps of the line's month for its gate replays, or an ended one for a seed it keeps.
  get held(): Money {
    if (this.waitsForGateTasks) {
      return this.gateReserve;
    }

    return this.keepsSeed
      ? this.seedCeiling
      : Money.none(this.state.budget.ceiling.currency);
  }

  get spendPool(): SpendPool {
    return poolOf(this.state.aim);
  }

  // Its seed was replayed, and before anyone proposes, its replays must show whether they reproduce the pattern; a search that proposes for a canary never replays the pattern's tasks.
  get awaitsReproduction(): boolean {
    return (
      this.state.stage.kind === 'seeding' &&
      this.state.seed.replay.hasEnded &&
      this.scoredPattern?.reproduction === null
    );
  }

  // While it seeds and does not know yet whether its seed reproduces the pattern: the pattern's tasks run first, so it can tell before the seed ends.
  get wantsReproduction(): boolean {
    return (
      this.state.stage.kind === 'seeding' &&
      this.state.aim !== null &&
      this.state.aim.reproduction === null
    );
  }

  // whole: read from the whole seed. Read from its pattern tasks only, it settles a pattern that does not recur on them; one that does waits for the other tasks, which may show it station-wide.
  reproduced(
    reproduction: PatternReproduction,
    at: Date,
    runIds: () => RunId,
    whole = true,
  ): Search {
    const { aim } = this.state;

    if (!this.wantsReproduction || aim === null) {
      return this;
    }

    const measured = aim.reproducedAs(reproduction);
    const noted = this.with({ aim: measured });
    const kind = measured.failureKind;

    if (!whole && (kind === 'task-bound' || kind === 'station-wide')) {
      return this;
    }
    // At a quiet station, where no new tasks come in time: proven on the held-out tasks when they could gate a fix, else proposed for a canary on the same seed.
    if (
      measured.quiet &&
      !(
        (kind === 'task-bound' || kind === 'station-wide') &&
        heldOutCouldGate({
          aim: measured,
          heldOut: this.state.split.heldOut.map((each) => each.taskId),
          repeats: this.state.budget.repeats,
          candidates: this.state.budget.perIteration,
        })
      )
    ) {
      const canary = noted.with({ aim: measured.forCanary() });

      return this.state.seed.replay.hasEnded
        ? canary.searchingAt(at, runIds)
        : canary;
    }

    switch (kind) {
      case 'task-bound':
        return this.state.seed.replay.hasEnded
          ? noted.searchingAt(at, runIds)
          : noted;
      // It shows on every task, so the held-out tasks gate a fix and it waits for no new ones.
      case 'station-wide': {
        const wide = noted.with({ gate: null });

        return this.state.seed.replay.hasEnded
          ? wide.searchingAt(at, runIds)
          : wide;
      }
      case 'rate':
        return noted.cutShort('not-replay-provable', at);
      case 'unmeasured':
      case null:
        return noted.cutShort('pattern-unmeasured', at);
    }
  }

  get split(): HeldOutSplit {
    return this.state.split;
  }

  // What a cut seed must still pair, first to last (R10-37).
  get replayOrder(): readonly TaskId[] {
    return replayOrderOf(this.state.split, this.state.aim);
  }

  // The order its seed replays in, its calibration's scarcer side first when it calibrates.
  firstTasksOf(
    replayId: ReplayId,
    calibrationOrder: readonly TaskId[],
  ): readonly TaskId[] {
    const { split, aim, seed, calibrates } = this.state;

    return !seed.replay.is(replayId) ||
      !calibrates ||
      calibrationOrder.length === 0
      ? this.replayOrder
      : calibratingSeedOrderOf(split, aim, calibrationOrder);
  }

  get visibleOriginals(): readonly RunId[] {
    return this.state.split.searchedRuns;
  }

  private shares: SearchCeilingSplit | null = null;

  get ceilingSplit(): SearchCeilingSplit {
    this.shares ??= this.state.budget.splitCeiling(
      this.state.split,
      this.state.calibrates,
    );

    return this.shares;
  }

  get calibrates(): boolean {
    return this.state.calibrates;
  }

  // Its first step while it runs: the seed calibrating the station.
  get isCalibrating(): boolean {
    return (
      this.isActive && this.state.calibrates && !this.state.seed.replay.hasEnded
    );
  }

  get seed(): SearchSeed {
    return this.state.seed;
  }

  get iterations(): readonly SearchIteration[] {
    return this.state.iterations;
  }

  get proposals(): readonly SearchProposal[] {
    return this.state.iterations.flatMap((each) => each.proposals);
  }

  get requests(): readonly SearchRequest[] {
    return requestsOf(this.state.stage);
  }

  get dropped(): readonly SearchRequest[] {
    return droppedOf(this.state.stage);
  }

  get asks(): readonly SearchAsk[] {
    return this.state.asks;
  }

  // The same ask, sent earlier: by the same person, under the same name, and for the same pattern or for none.
  earlierAsk(
    requester: UserId | null,
    name: CandidateName,
    pattern: PatternAim | null,
  ): SearchAsk | null {
    return this.isFor(pattern)
      ? (this.state.asks.find(
          (each) => each.isAskedBy(requester) && each.isNamed(name),
        ) ?? null)
      : null;
  }

  briefed(ask: SearchAsk): boolean {
    return this.agentIterationsFor(ask).some(
      (each) => each.current === 'running' || each.current === 'ended',
    );
  }

  agentProposedFor(ask: SearchAsk): boolean {
    return this.agentIterationsFor(ask).some((each) =>
      each.proposals.some((proposal) => proposal.requestedBy === null),
    );
  }

  // Why the station's file takes none of what the agent proposed for the ask, when Spotlight refused it for that.
  unwritableFor(ask: SearchAsk): string | null {
    return lastUnwritable(this.agentIterationsFor(ask));
  }

  // The same for its next agent, while such a change is still refused.
  get unwritable(): string | null {
    return this.somebodyAskedForIt
      ? null
      : lastUnwritable(this.state.iterations);
  }

  private agentIterationsFor(ask: SearchAsk): readonly SearchIteration[] {
    return this.state.iterations.filter(
      (each) => each.number >= ask.from && each.kind === 'propose',
    );
  }

  get requesters(): readonly UserId[] {
    return this.requested
      .map((each) => each.requestedBy)
      .filter(
        (each, at, all) => all.findIndex((other) => other.equals(each)) === at,
      );
  }

  // What the same person requested earlier under the same name, and for the same pattern or for none.
  earlierRequests(
    requester: UserId,
    name: CandidateName,
    pattern: PatternAim | null,
  ): readonly CandidateId[] {
    if (!this.isFor(pattern)) {
      return [];
    }

    return this.requested
      .filter(
        (each) => each.requestedBy.equals(requester) && each.name.equals(name),
      )
      .map((each) => each.candidateId);
  }

  get requested(): readonly {
    readonly candidateId: CandidateId;
    readonly name: CandidateName;
    readonly requestedBy: UserId;
  }[] {
    return [
      ...this.proposals.flatMap((each) =>
        each.requestedBy
          ? [
              {
                candidateId: each.candidateId,
                name: each.name,
                requestedBy: each.requestedBy,
              },
            ]
          : [],
      ),
      ...this.requests,
      ...this.dropped,
    ];
  }

  holdsRequest(candidateId: CandidateId): boolean {
    return (
      this.requested.some((each) => each.candidateId.equals(candidateId)) ||
      this.state.asks.some((each) => each.id.equals(candidateId))
    );
  }

  get openingRequest(): CandidateId | null {
    return this.state.trigger === 'request'
      ? (firstOf(this.requested)?.candidateId ??
          firstOf(this.state.asks)?.id ??
          null)
      : null;
  }

  // The code is the pattern's signal; its tasks may grow while the search runs.
  private isFor(pattern: PatternAim | null): boolean {
    const { aim } = this.state;

    return aim?.code === pattern?.code && aim?.claim === pattern?.claim;
  }

  // Spotlight asked for it by itself, for a pattern it found, and no person did.
  get startedBySpotlight(): boolean {
    const opening = this.openingRequest;

    return (
      opening !== null &&
      this.state.asks.some(
        (each) => each.id.equals(opening) && each.bySpotlight,
      )
    );
  }

  // A person started it, or asked its agent for something since. Then they can make by hand what it finds, also where Spotlight can't write it.
  get somebodyAskedForIt(): boolean {
    return (
      (this.state.trigger === 'request' && !this.startedBySpotlight) ||
      this.state.asks.some((each) => !each.bySpotlight)
    );
  }

  get requestIteration(): number {
    const last = this.lastIteration;

    return last?.awaitsRequests
      ? last.number
      : this.state.iterations.length + 1;
  }

  // An ask waits until an iteration of the agent took it up; all that wait share the next one.
  private get asksWait(): boolean {
    return this.state.asks.some(
      (each) => this.agentIterationsFor(each).length === 0,
    );
  }

  // While an ask waits, a request joins one planned already, or leaves the ask an iteration after its own. It counts iterations, not money: the ask may still find the ceiling reached.
  private get leavesAsksAnIteration(): boolean {
    return (
      !this.asksWait ||
      this.hasRequests ||
      this.requestIteration < this.state.budget.iterations
    );
  }

  // A search that aims at a pattern answers only its own ask.
  get takesRequests(): boolean {
    return (
      this.state.aim === null &&
      isStillSearching(this.state.stage.kind) &&
      this.requestIteration <= this.state.budget.iterations &&
      this.leavesAsksAnIteration &&
      this.requests.length < this.state.budget.perIteration &&
      (this.hasRequests || this.affordsIteration)
    );
  }

  get takesAsks(): boolean {
    return (
      this.state.aim === null &&
      (this.state.stage.kind === 'seeding' ||
        this.state.stage.kind === 'searching') &&
      this.state.agent !== null &&
      this.askIteration <= this.state.budget.iterations &&
      this.affordsIteration
    );
  }

  get askIteration(): number {
    const next = this.state.iterations.length + 1;

    return this.hasRequests && !this.lastIteration?.awaitsRequests
      ? next + 1
      : next;
  }

  // The look into why it stalled that ended it: none when it went on after one, for what a person asked meanwhile.
  get endingReflection(): SearchIteration | null {
    const last = this.lastIteration;

    return last?.reflects && last.endedSearch ? last : null;
  }

  get heldOut(): readonly HeldOutReplay[] {
    return this.stopped?.heldOut ?? [];
  }

  get stage(): SearchStage {
    return this.state.stage;
  }

  get current(): SearchState {
    return this.state.stage.kind;
  }

  get stopReason(): SearchStopReason | null {
    return this.stopped?.stopReason ?? null;
  }

  // Its money ran out before it compared its candidates in full: it stopped at its ceiling, or a candidate's replay did.
  get cutByCeiling(): boolean {
    return (
      this.stopReason === 'ceiling-reached' ||
      this.proposals.some((each) => each.replay.end === 'ceiling-reached')
    );
  }

  // What the seed's reading lacked, when it stopped the search uncalibrated.
  get calibrationLack(): CalibrationLack | null {
    return this.stopReason === 'replay-uncalibrated'
      ? (this.state.seed.calibrationLack ?? null)
      : null;
  }

  get trigger(): SearchTrigger {
    return this.state.trigger;
  }

  get pick(): SearchPick | null {
    const { stage } = this.state;

    return stage.kind === 'finished' ? stage.pick : null;
  }

  get awaitsPick(): boolean {
    const { stage } = this.state;

    return (
      stage.kind === 'finished' &&
      stage.pick === null &&
      this.state.gate?.isPending !== true
    );
  }

  // Its pick of this candidate stands: it was not taken back since.
  stillPicks(candidateId: CandidateId): boolean {
    return this.pickedCandidate?.equals(candidateId) === true;
  }

  get pickedCandidate(): CandidateId | null {
    const { pick } = this;

    return pick?.outcome === 'picked' ? pick.candidateId : null;
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get endedAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'finished' || stage.kind === 'stopped'
      ? stage.endedAt
      : null;
  }

  get version(): number {
    return this.state.version;
  }

  get isActive(): boolean {
    return !SEARCH_LIFECYCLE.isTerminal(this.state.stage.kind);
  }

  get activeRun(): RunId | null {
    const last = this.lastIteration;

    return last?.ownsActiveRun ? last.runId : null;
  }

  // The agent run that the end of the search left going.
  get runToCancel(): RunId | null {
    return this.isActive ? null : this.activeRun;
  }

  get wantedNoMore(): boolean {
    return [this.stopReason, this.gateStoppedFor].some(
      (reason) => reason !== null && isWantedNoMore(reason),
    );
  }

  get budgetLeft(): Money {
    return this.spentWithJudging.leftUnder(this.state.budget.ceiling);
  }

  // What judging its runs cost so far.
  get judged(): Money {
    return this.state.judged;
  }

  // What it spent on runs and on judging them, which its ceiling covers together (R10-21).
  get spentWithJudging(): Money {
    return this.spent.plus(this.state.judged);
  }

  // Judging that cost more than the ceiling kept for it, which runs then cannot spend.
  private get judgingOverrun(): Money {
    return this.state.budget.judgingPart.leftUnder(this.state.judged);
  }

  get spent(): Money {
    const ceiling = this.state.budget.ceiling;
    const ceilingSplit = this.ceilingSplit;
    const inCurrency = (spends: readonly Money[]): Money =>
      spends
        .filter((each) => each.sameCurrencyAs(ceiling))
        .reduce((sum, each) => sum.plus(each), Money.none(ceiling.currency));
    const replays = this.replays.map((each) => this.priced(each));
    const agents = this.state.iterations.map((each) => {
      const priced = inCurrency(each.agentSpent?.spends ?? []);

      return each.agentUnpriced(ceiling) &&
        priced.isWithin(ceilingSplit.agentRun)
        ? ceilingSplit.agentRun
        : priced;
    });

    return [...replays, ...agents].reduce(
      (sum, each) => sum.plus(each),
      Money.none(ceiling.currency),
    );
  }

  // The part of what it spent that the replays of a gate reopened after it ended spent: they run on money of their own, beyond the ceiling.
  get spentBeyondCeiling(): Money {
    const { gate, budget } = this.state;
    const own = gate?.isReopened ? gate.ownReplays : [];

    return own.reduce(
      (sum, each) => sum.plus(this.priced(each)),
      Money.none(budget.ceiling.currency),
    );
  }

  private priced(replay: SearchReplay): Money {
    const { ceiling } = this.state.budget;
    const priced =
      replay.spent?.sameCurrencyAs(ceiling) === true
        ? replay.spent
        : Money.none(ceiling.currency);

    return priced.plus(this.ceilingSplit.perRun.scaled(replay.unpriced, 1));
  }

  private get replays(): readonly SearchReplay[] {
    return [
      this.state.seed.replay,
      ...this.proposals.map((each) => each.replay),
      ...this.heldOut.map((each) => each.replay),
      ...(this.state.gate?.allReplays ?? []),
    ];
  }

  iterationOf(run: RunId): SearchIteration | null {
    return this.state.iterations.find((each) => each.ran(run)) ?? null;
  }

  queueRun(run: RunId): Search {
    return this.changingIteration(run, (each) => each.queued());
  }

  recordRunEnd(
    run: RunId,
    ending: RunEnding,
    at: Date,
    runIds: () => RunId,
  ): Search {
    return this.changingIteration(run, (each) =>
      each.ended(ending.failed, ending.started),
    ).advancedAt(at, runIds);
  }

  recordAgentSpend(
    run: RunId,
    spent: ModelSpent,
    at: Date,
    runIds: () => RunId,
  ): Search {
    return this.changingIteration(run, (each) =>
      each.spentByAgent(spent),
    ).advancedAt(at, runIds);
  }

  get wantedIteration(): SearchIteration | null {
    const last = this.lastIteration;

    return this.isActive && last?.current === 'wanted' ? last : null;
  }

  get wantsHoldingOut(): boolean {
    const { stage } = this.state;

    return stage.kind === 'holding-out' && stage.heldOut.length === 0;
  }

  get awaitingAgentSpend(): readonly SearchIteration[] {
    return this.state.iterations.filter((each) => each.awaitsAgentSpend);
  }

  get replayIds(): readonly ReplayId[] {
    return this.replays.map((each) => each.replayId);
  }

  // A calibrating seed its pattern's reading cut short runs on as the station's calibration.
  keepsReplay(replayId: ReplayId): boolean {
    const reason = this.stopReason;

    return reason !== null && this.keepsSeedAfter(reason, replayId);
  }

  private keepsSeedAfter(
    reason: SearchStopReason,
    replayId: ReplayId,
  ): boolean {
    const { seed } = this.state;

    return (
      this.state.calibrates &&
      leavesSeedMeasuring(reason) &&
      seed.replay.is(replayId) &&
      !seed.replay.hasEnded
    );
  }

  get unendedReplays(): readonly ReplayId[] {
    return this.replays
      .filter((each) => !each.hasEnded)
      .map((each) => each.replayId);
  }

  private comparedCeiling(searched: SearchProposal | null): Money {
    if (!searched) {
      return this.heldOutCeiling;
    }

    return (
      searched.replay.ceiling ??
      (searched.requestedBy
        ? this.requestedCeiling
        : this.ceilingSplit.searchReplay)
    );
  }

  // Its seed sized to the calibration it replays at its own runs' price, within its share and the answer's; itself while that ceiling pays for it.
  seedSizedFor(
    prices: Pick<PricedRuns, 'p90' | 'runs'>,
    tasks: number,
  ): Search {
    const { budget, seed } = this.state;

    if (
      !this.isCalibrating ||
      prices.runs < budget.concurrency ||
      !prices.p90.sameCurrencyAs(budget.ceiling)
    ) {
      return this;
    }

    const need = calibrationCost(prices, tasks, budget.concurrency);
    const room = this.ceilingSplit.seedCalibration;
    const sized = need.isWithin(room) ? need : room;

    return sized.isWithin(this.seedCeiling)
      ? this
      : this.with({ seed: { ...seed, replay: seed.replay.sizedTo(sized) } });
  }

  // What its seed may spend.
  get seedCeiling(): Money {
    return this.state.seed.replay.ceiling ?? this.ceilingSplit.seedReplay;
  }

  // The answer replay's share, less what a seed sized to its calibration took of it.
  get oracleShare(): Money {
    const { seedReplay, oracle } = this.ceilingSplit;
    const taken = seedReplay.leftUnder(this.seedCeiling);

    return taken.leftUnder(oracle);
  }

  // A run of the live config as the seed measured it, or the planned share of one until it has.
  get perRunCost(): Money {
    return this.seedPerRunCost ?? this.ceilingSplit.perRun;
  }

  // A run of the live config as the seed measured it; null until it has.
  get seedPerRunCost(): Money | null {
    return this.state.seed.replay.perRunAt(this.ceilingSplit.perRun);
  }

  /**
   * A run of a candidate: as its searched replay measured once that ended on
   * enough runs to price one, else a live config's run at its model's share
   * of the price. Never above a live config's run, so a dearer candidate is
   * funded as before; the replay's ceiling still bounds what it spends.
   */
  private candidatePerRunCost(
    candidateId: CandidateId,
    share: RunShare,
  ): Money {
    const live = this.perRunCost;
    const searched = this.proposals.find((each) =>
      each.candidateId.equals(candidateId),
    )?.replay;
    const observed =
      searched?.hasEnded && searched.measured >= MIN_PAIRED_TASKS
        ? searched.perRunAt(this.ceilingSplit.perRun)
        : null;
    const estimate = observed ?? live.scaledUp(share.parts, share.of);

    return estimate.amount > 0 && estimate.isWithin(live) ? estimate : live;
  }

  // The replay handed the answer runs only after a seed that finished.
  private get oracleReserve(): Money {
    const { end } = this.state.seed.replay;

    return end === null || end === 'finished'
      ? this.oracleShare
      : Money.none(this.state.budget.ceiling.currency);
  }

  // Enough to replay the seed and one candidate on the gate's tasks, kept until it plans them.
  private get gateReserve(): Money {
    const { gate, budget } = this.state;

    return gate && !gate.hasReplayed
      ? budget
          .repeatedCost(this.perRunCost, gate.needed, GATE_REPEATS)
          .scaled(2, 1)
      : Money.none(budget.ceiling.currency);
  }

  private get reserved(): Money {
    return this.oracleReserve.plus(this.gateReserve);
  }

  // What the search spent, what it funded replays still running with and judging their runs, the seed's share while it runs, and the agent runs not yet charged.
  private get committed(): Money {
    const seed = this.state.seed.replay;
    const currency = this.state.budget.ceiling.currency;
    const funded = [
      ...(seed.hasEnded ? [] : [this.seedCeiling]),
      ...this.replays.flatMap((each) =>
        !each.hasEnded && !each.is(seed.replayId) && each.ceiling
          ? [each.ceiling]
          : [],
      ),
    ].reduce((sum, each) => sum.plus(each), Money.none(currency));
    const agents = this.state.iterations
      .filter((each) => each.runId !== null && each.agentSpent === null)
      .map(() => this.ceilingSplit.agentRun);

    return agents.reduce(
      (sum, each) => sum.plus(each),
      this.spent
        .plus(this.judgingOverrun)
        .plus(funded)
        .plus(this.judgingOf(funded)),
    );
  }

  // What judging these runs costs, at what judging cost the runs it replayed so far, while its ceiling keeps nothing for judging and runs pay for it.
  private judgingOf(runs: Money): Money {
    const { budget, judged } = this.state;
    const replayed = this.replayedRuns;

    return budget.judgingPart.amount === 0 &&
      replayed.amount > 0 &&
      judged.sameCurrencyAs(runs)
      ? runs.scaledUp(microsOf(judged), microsOf(replayed))
      : Money.none(runs.currency);
  }

  // The part of this money its runs may spend, so that judging them fits beside it.
  private runsWithin(money: Money): Money {
    const { budget, judged } = this.state;
    const replayed = this.replayedRuns;

    return budget.judgingPart.amount === 0 &&
      replayed.amount > 0 &&
      judged.sameCurrencyAs(money)
      ? money.scaled(microsOf(replayed), microsOf(replayed.plus(judged)))
      : money;
  }

  // What the replays that ended spent on their runs.
  private get replayedRuns(): Money {
    const currency = this.state.budget.ceiling.currency;

    return this.replays.reduce(
      (sum, each) =>
        each.spent?.sameCurrencyAs(sum) ? sum.plus(each.spent) : sum,
      Money.none(currency),
    );
  }

  // Kept from the start so rounds cannot spend it: holding out one candidate on every held-out task, or the planned share where that is more.
  private get heldOutReserve(): Money {
    const planned = this.ceilingSplit.heldOutReserve;
    const needed = this.heldOutCheckCost;

    return planned.isWithin(needed) ? needed : planned;
  }

  // Holding out one candidate on every held-out task at a run's price, and judging them.
  private get heldOutCheckCost(): Money {
    const runs = this.state.budget.comparisonCost(
      this.perRunCost,
      this.state.split.heldOutRuns.length,
    );

    return runs.plus(this.judgingOf(runs));
  }

  private comparisonCost(runs: number): Money {
    return this.state.budget.comparisonCost(
      this.perRunCost,
      Math.min(MIN_PAIRED_TASKS, runs),
    );
  }

  private get candidateMinimum(): Money {
    return this.comparisonCost(this.state.split.searchedRuns.length);
  }

  // seedRan: the runs the seed replayed, which bound what a candidate can pair on once it stopped at its ceiling.
  private candidateFull(seedRan: readonly RunId[] | null): Money {
    return this.state.budget.comparisonCost(
      this.perRunCost,
      this.comparableRuns(this.state.split.searchedRuns, seedRan).length,
    );
  }

  // What searched candidates may still spend, beside the held-out reserve.
  private get candidateFunds(): Money {
    return this.runsWithin(
      this.committed
        .plus(this.reserved)
        .plus(this.heldOutReserve)
        .leftUnder(this.state.budget.runCeiling),
    );
  }

  // Each candidate, in the order the agent proposes them, gets enough for every searched task or else all that is left; none runs on less than a comparison needs.
  private fundingFrom(
    left: Money,
    seedRan: readonly RunId[] | null,
  ): Money | null {
    if (!this.candidateMinimum.isWithin(left)) {
      return null;
    }

    const full = this.candidateFull(seedRan);

    return full.isWithin(left) ? full : left;
  }

  // How many more candidates the search can replay in this iteration.
  fundedProposals(seedRan: readonly RunId[] | null): number {
    const proposed = this.lastIteration?.proposals.length ?? 0;
    let left = this.candidateFunds;
    let funded = 0;

    while (funded < this.state.budget.perIteration - proposed) {
      const funding = this.fundingFrom(left, seedRan);

      if (!funding) {
        break;
      }

      left = funding.leftUnder(left);
      funded += 1;
    }

    return funded;
  }

  // The best candidates the money left holds out on every held-out task.
  private get heldOutFunded(): number {
    const left = this.committed
      .plus(this.reserved)
      .leftUnder(this.state.budget.runCeiling);
    const each = this.heldOutCheckCost;
    const funded =
      each.amount > 0
        ? Math.floor(left.amount / each.amount + 1e-9)
        : this.state.budget.perIteration;

    return Math.min(this.state.budget.perIteration, funded);
  }

  // The held-out replays share what is left once searching stopped.
  private get heldOutCeiling(): Money {
    const waiting = this.heldOut.filter((each) => !each.replay.hasEnded).length;
    const left = this.runsWithin(
      this.committed
        .plus(this.reserved)
        .leftUnder(this.state.budget.runCeiling)
        .scaled(1, Math.max(1, waiting)),
    );

    return left.amount > 0 ? left : this.ceilingSplit.heldOutReplay;
  }

  // A replay funded for fewer runs than it could pair replays only those, so it can finish; never fewer than a comparison needs.
  private fundedRuns(
    runs: readonly RunId[],
    ceiling: Money,
    perRun: Money,
  ): readonly RunId[] {
    const funded = this.state.budget.runsFundedBy(ceiling, perRun);

    return funded >= MIN_PAIRED_TASKS && funded < runs.length
      ? runs.slice(0, funded)
      : runs;
  }

  private get seedCapped(): boolean {
    return this.state.seed.replay.end === 'ceiling-reached';
  }

  private get goesOnAfterSeed(): boolean {
    return this.hasRequests
      ? this.leavesRoomForRequests
      : this.state.agent !== null && this.affordsIteration;
  }

  // A person's test runs on what is left even below a comparison's minimum, and its result says when it was inconclusive.
  private get leavesRoomForRequests(): boolean {
    return !this.committed
      .plus(this.reserved)
      .plus(this.ceilingSplit.heldOutReserve)
      .meets(this.state.budget.runCeiling);
  }

  // A requested candidate may spend what the seed left, beside the held-out reserve, shared with the other requested ones still to run.
  private get requestedCeiling(): Money {
    const ceilings = this.ceilingSplit;
    const waiting = this.proposals.filter(
      (each) => each.requestedBy !== null && !each.replay.hasEnded,
    ).length;
    const left = this.committed
      .plus(this.reserved)
      .plus(ceilings.heldOutReserve)
      .leftUnder(this.state.budget.runCeiling)
      .scaled(1, Math.max(1, waiting));

    if (this.seedCapped || ceilings.searchReplay.isWithin(left)) {
      return left;
    }

    return ceilings.searchReplay;
  }

  // Once the seed stopped at its ceiling, a candidate replays only the runs the seed replayed, so each one has a pair.
  private comparableRuns(
    runs: readonly RunId[],
    seedRan: readonly RunId[] | null,
  ): readonly RunId[] {
    if (!this.seedCapped || !seedRan) {
      return runs;
    }

    const paired = runs.filter((run) =>
      seedRan.some((each) => each.equals(run)),
    );

    return paired.length > 0 ? paired : runs;
  }

  // A cost ladder replays one rung at a time: a rung waits for the one before it (R11-P2-75).
  private get waitingRungs(): readonly SearchProposal[] {
    return this.stepsDownTheLadder
      ? this.proposals.filter((each) => !each.replay.hasEnded).slice(1)
      : [];
  }

  // Those of its replays that have not started and may start now.
  get startableReplays(): readonly ReplayId[] {
    return this.replaysAwaitingStart.filter(
      (replayId) => !this.waitingRungs.some((each) => each.replay.is(replayId)),
    );
  }

  get replaysAwaitingStart(): readonly ReplayId[] {
    return this.replays
      .filter((each) => each.awaitsStart)
      .map((each) => each.replayId);
  }

  // seedRan: the runs the seed replayed, which matter once it stopped at its ceiling. share: what a run of the compared candidate costs beside a live config's run, by its model's price.
  plannedReplay(
    replayId: ReplayId,
    seedRan: readonly RunId[] | null,
    share: RunShare = WHOLE_RUN,
  ): SearchReplayTerms | null {
    const { seed, split, budget } = this.state;
    const ceilings = this.ceilingSplit;

    if (seed.replay.is(replayId)) {
      // Proposing for a canary, a seed that does not calibrate replays only the runs it split, none of the pattern's tasks, so it is no baseline of the whole set.
      const partOfSet =
        !this.state.calibrates &&
        this.state.aim?.setOutToProveByReplay === false;

      return {
        replayId,
        candidateId: seed.candidateId,
        baseline: !partOfSet,
        calibration: this.state.calibrates,
        ceiling: this.seedCeiling,
        unpricedRate: ceilings.perRun,
        repeats: budget.seedRepeats,
        runSubset: partOfSet
          ? [...split.searchedRuns, ...split.heldOutRuns]
          : null,
        pairwiseReferenceId: null,
      };
    }

    const gated = this.gateTermsOf(replayId);

    if (gated) {
      return gated;
    }

    const searched = this.proposals.find((each) => each.replay.is(replayId));
    const heldOut = this.heldOut.find((each) => each.replay.is(replayId));
    const compared = searched ?? heldOut;

    if (!compared) {
      return null;
    }

    const ceiling = this.comparedCeiling(searched ?? null);

    return {
      replayId,
      candidateId: compared.candidateId,
      baseline: false,
      calibration: false,
      ceiling,
      unpricedRate: ceilings.perRun,
      repeats: budget.repeats,
      runSubset: this.fundedRuns(
        this.comparableRuns(
          searched ? split.searchedRuns : split.heldOutRuns,
          seedRan,
        ),
        ceiling,
        this.candidatePerRunCost(compared.candidateId, share),
      ),
      pairwiseReferenceId: seed.replay.replayId,
    };
  }

  // The candidate a searched or held-out replay compares with the seed; null for any other replay.
  comparedCandidateOf(replayId: ReplayId): CandidateId | null {
    return (
      [...this.proposals, ...this.heldOut].find((each) =>
        each.replay.is(replayId),
      )?.candidateId ?? null
    );
  }

  // The seed and the gated candidates replay every gate task twice, each candidate side by side with the seed.
  private gateTermsOf(replayId: ReplayId): SearchReplayTerms | null {
    const { gate } = this.state;
    const seed = gate?.seed;
    const probe = gate?.probe;

    if (probe?.replay.is(replayId) && !seed?.is(replayId)) {
      return {
        replayId,
        candidateId: this.state.seed.candidateId,
        baseline: false,
        calibration: false,
        ceiling: probe.replay.ceiling ?? this.ceilingSplit.heldOutReplay,
        unpricedRate: this.ceilingSplit.perRun,
        repeats: GATE_REPEATS,
        runSubset: probe.tasks.map((each) => each.runId),
        pairwiseReferenceId: null,
      };
    }
    if (!gate || !seed || !gate.holds(replayId)) {
      return null;
    }

    const candidate = gate.replays.find((each) => each.replay.is(replayId));
    const replay = candidate?.replay ?? seed;

    return {
      replayId,
      candidateId: candidate?.candidateId ?? this.state.seed.candidateId,
      baseline: false,
      calibration: false,
      ceiling: replay.ceiling ?? this.ceilingSplit.heldOutReplay,
      unpricedRate: this.ceilingSplit.perRun,
      repeats: GATE_REPEATS,
      runSubset: gate.tasks.map((each) => each.runId),
      pairwiseReferenceId: candidate ? seed.replayId : null,
    };
  }

  // seedRan: the runs the seed replayed, which matter once it stopped at its ceiling.
  acceptProposal(
    run: RunId,
    proposal: AcceptedProposal,
    seedRan: readonly RunId[] | null,
  ): Search {
    const iteration = this.proposingIn(run);

    if (this.names(proposal.name)) {
      throw new SearchCandidateNameTakenError(proposal.name.value);
    }

    const left = this.candidateFunds;
    const funding = this.fundingFrom(left, seedRan);

    if (!funding) {
      throw new SearchUnfundedError(
        left,
        this.candidateMinimum,
        Math.min(MIN_PAIRED_TASKS, this.state.split.searchedRuns.length),
      );
    }

    const accepted = this.changingIteration(run, () =>
      iteration.acceptProposal(
        SearchProposal.of({
          candidateId: proposal.candidateId,
          name: proposal.name,
          replay: SearchReplay.planned(proposal.replayId, funding),
          improved: null,
          requestedBy: null,
        }),
      ),
    );

    // On a cost ladder, a rung goes untried once one passed (R11-P2-75).
    if (
      this.stepsDownTheLadder &&
      this.proposals.some((each) => each.improved === true)
    ) {
      return accepted.untried([proposal.replayId]);
    }

    return accepted.waitingRungs.some((each) =>
      each.replay.is(proposal.replayId),
    )
      ? accepted
      : accepted.planning([proposal.replayId]);
  }

  get stepsDownTheLadder(): boolean {
    return this.state.aim?.stepsDownTheLadder === true;
  }

  // Whether the candidate the replay tried improved: off a ladder, as the caller read it; on a cost ladder, a rung passes only when it cut the pattern within the regression limit, so that a dearer rung is tried after it (R11-P2-75).
  improvedBy(
    replayId: ReplayId,
    read: {
      readonly cut: boolean;
      // Read only on a ladder.
      readonly scores: () => SearchScores;
      readonly threshold: ReplayThreshold | null;
    },
  ): boolean {
    if (!this.stepsDownTheLadder) {
      return read.cut;
    }

    const proposal = this.proposals.find((each) => each.replay.is(replayId));
    const scored =
      proposal &&
      read
        .scores()
        .candidates.find((each) =>
          each.candidateId.equals(proposal.candidateId),
        );

    return rungPasses({
      cut: read.cut,
      regressions: scored?.regressions.searched ?? null,
      threshold: read.threshold,
    });
  }

  // The model its next candidate must try, on a cost ladder; null past its last rung or off a ladder.
  get nextRung(): string | null {
    return this.state.aim?.ladder[this.proposals.length] ?? null;
  }

  get ladderRungs(): readonly LadderRung[] {
    return ladderRungsOf(
      this.state.aim?.ladder ?? [],
      this.proposals.map((each) => ({
        improved: each.improved,
        ended: each.replay.hasEnded,
      })),
    );
  }

  // The rung that just ended passed: the dearer rungs go untried, as nothing cheaper remains. Else the next rung replays.
  private ladderStepped(passed: boolean): Search {
    const waiting = this.proposals.filter((each) => !each.replay.hasEnded);
    const next = firstOf(waiting);

    if (
      !this.stepsDownTheLadder ||
      next === undefined ||
      waiting.some((each) => each.replay.started)
    ) {
      return this;
    }

    return passed
      ? this.untried(waiting.map((each) => each.replay.replayId))
      : this.planning([next.replay.replayId]);
  }

  // Rungs never replayed end stopped, having spent nothing.
  private untried(replayIds: readonly ReplayId[]): Search {
    const none = {
      spent: Money.none(this.state.budget.ceiling.currency),
      unpriced: 0,
    };

    return this.with({
      iterations: this.state.iterations.map((iteration) =>
        replayIds.reduce(
          (each, replayId) =>
            each.replayEnded(replayId, 'stopped', none, false),
          iteration,
        ),
      ),
    });
  }

  request(request: SearchRequest): Search {
    const { stage } = this.state;

    if (
      !this.takesRequests ||
      (stage.kind !== 'seeding' && stage.kind !== 'searching')
    ) {
      throw new SearchTakesNoRequestsError(this.id.value);
    }
    if (this.names(request.name)) {
      throw new SearchCandidateNameTakenError(request.name.value);
    }

    return this.with({
      stage: { ...stage, requests: [...stage.requests, request] },
    });
  }

  ask(ask: SearchAsk): Search {
    if (!this.takesAsks || ask.from !== this.askIteration) {
      throw new SearchTakesNoRequestsError(this.id.value);
    }
    if (this.names(ask.name)) {
      throw new SearchCandidateNameTakenError(ask.name.value);
    }

    return this.with({ asks: [...this.state.asks, ask] });
  }

  private names(name: CandidateName): boolean {
    return (
      this.proposals.some((each) => each.isNamed(name)) ||
      this.requests.some((each) => each.isNamed(name)) ||
      this.state.asks.some((each) => each.isNamed(name))
    );
  }

  requestsTaken(
    replayIds: () => ReplayId,
    at: Date,
    runIds: () => RunId,
  ): Search {
    const last = this.lastIteration;

    if (!this.isActive || !last?.awaitsRequests) {
      throw new InvalidSearchError(
        'takes requested candidates only into an iteration that waits for them',
      );
    }

    const proposals = this.requests.map((each) =>
      SearchProposal.of({
        candidateId: each.candidateId,
        name: each.name,
        replay: SearchReplay.planned(replayIds()),
        improved: null,
        requestedBy: each.requestedBy,
      }),
    );
    const taken = last.taken(proposals);

    return this.with({
      iterations: this.state.iterations.map((each) =>
        each === last ? taken : each,
      ),
      stage: this.stageRequesting([]),
    })
      .planning(proposals.map((each) => each.replay.replayId))
      .advancedAt(at, runIds);
  }

  reflectingOn(
    run: RunId,
    incumbent: CandidateId,
    tasks: readonly ReflectedTask[],
    at: Date,
    runIds: () => RunId,
  ): Search {
    const iteration = this.iterationOf(run);

    if (!iteration?.reflects || iteration.current !== 'wanted') {
      throw new InvalidSearchError(
        'can look into failing tasks only in a pending reflection',
      );
    }
    if (
      !tasks.every((task) =>
        this.state.split.searched.some(
          (each) =>
            each.taskId.equals(task.taskId) &&
            each.runId.equals(task.originalRunId),
        ),
      )
    ) {
      throw new InvalidSearchError(
        'can look only into searched tasks, not held-out ones',
      );
    }

    if (
      !incumbent.equals(this.state.seed.candidateId) &&
      !this.proposals.some((each) => each.candidateId.equals(incumbent))
    ) {
      throw new InvalidSearchError(
        'can look only into failures of its seed or its candidates',
      );
    }

    return this.changingIteration(run, (each) =>
      each.reflectingOn(incumbent, tasks),
    ).advancedAt(at, runIds);
  }

  recordCause(run: RunId, input: CauseInput, at: Date): Search {
    const iteration = this.iterationOf(run);

    if (this.state.stage.kind !== 'searching' || !iteration?.ownsActiveRun) {
      throw new SearchIterationClosedError(run.value);
    }
    if (!iteration.reflects) {
      throw new SearchNotReflectingError();
    }

    const task = iteration.taskReflectedOn(input.taskId);

    if (!task) {
      throw new UnknownSearchTaskError(input.taskId.value);
    }

    const cause = FailureCause.of({ task, ...input, at });

    return this.changingIteration(run, (each) => each.causeRecorded(cause));
  }

  // With the reason, when only the station's file stood in the way.
  proposalRejected(run: RunId, unwritable: string | null = null): Search {
    const iteration = this.proposingIn(run);

    return this.changingIteration(run, () => iteration.rejected(unwritable));
  }

  recordReplayEndState(
    replayId: ReplayId,
    end: ReplayEndState,
    charge: ReplayCharge,
    at: Date,
    runIds: () => RunId,
    improved: boolean,
    judgedNone = false,
    uncalibrated: CalibrationLack | null = null,
  ): Search {
    const { seed } = this.state;

    if (seed.replay.is(replayId)) {
      if (seed.replay.hasEnded) {
        return this.replaySpent(replayId, charge);
      }

      const { aim } = this.state;
      // A low-risk change goes on where the seed found replays do not track live work: a canary of live work proves it instead (R11-P2-61). A person's own change may be more than a removal, so it stops.
      const untrusted =
        uncalibrated !== null &&
        aim?.aimsAtLowRiskChange === true &&
        this.requested.length === 0;
      const noted = this.with({
        seed: { ...seed, replay: seed.replay.endedAs(end, charge) },
        ...(untrusted ? { aim: aim.withoutReplayTrust() } : {}),
      });

      if (!SEARCH_LIFECYCLE.can('search', this.state.stage.kind)) {
        return noted;
      }
      if (end === 'finished' && judgedNone) {
        return noted.cutShort('seed-unjudged', at);
      }
      if (
        uncalibrated &&
        !untrusted &&
        !judgedNone &&
        (end === 'finished' || end === 'ceiling-reached')
      ) {
        return noted
          .with({
            seed: {
              ...noted.state.seed,
              calibrationLack: ceilingReachedIn(
                uncalibrated,
                end === 'ceiling-reached',
              ),
            },
          })
          .cutShort('replay-uncalibrated', at);
      }
      if (
        end === 'finished' ||
        (end === 'ceiling-reached' && !judgedNone && noted.goesOnAfterSeed)
      ) {
        return noted.awaitsReproduction ? noted : noted.searchingAt(at, runIds);
      }

      return end === 'ceiling-reached'
        ? noted.searching.ranItsCourse('ceiling-reached', at)
        : noted.cutShort('seed-failed', at);
    }

    if (this.state.gate?.holds(replayId)) {
      const gated = this.with({
        gate: this.state.gate.replayChanged(replayId, (replay) =>
          replay.endedAs(end, charge),
        ),
      });
      const settles =
        this.state.stage.kind === 'finished' &&
        this.state.gate.isPending &&
        gated.state.gate?.isPending === false;

      return settles ? gated.gateSettled() : gated.heldOutAt(at);
    }

    if (this.heldOut.some((each) => each.replay.is(replayId))) {
      return this.with({
        stage: this.stageHolding(
          this.heldOut.map((each) =>
            each.replay.is(replayId)
              ? { ...each, replay: each.replay.endedAs(end, charge) }
              : each,
          ),
        ),
      }).heldOutAt(at);
    }

    const iterations = this.state.iterations.map((each) =>
      each.replayEnded(replayId, end, charge, improved),
    );

    return iterations.every(
      (each, place) => each === this.state.iterations[place],
    )
      ? this
      : this.with({ iterations })
          .ladderStepped(improved)
          .advancedAt(at, runIds);
  }

  replaySpent(replayId: ReplayId, charge: ReplayCharge): Search {
    const { seed } = this.state;
    const seedReplay = seed.replay.spentAs(charge);
    const heldOut = this.heldOut.map((each) => {
      const replay = each.replay.is(replayId)
        ? each.replay.spentAs(charge)
        : each.replay;

      return replay === each.replay ? each : { ...each, replay };
    });
    const iterations = this.state.iterations.map((each) =>
      each.replaySpent(replayId, charge),
    );
    const gate =
      this.state.gate?.replayChanged(replayId, (replay) =>
        replay.spentAs(charge),
      ) ?? null;
    const changed =
      (seed.replay.is(replayId) && seedReplay !== seed.replay) ||
      heldOut.some((each, place) => each !== this.heldOut[place]) ||
      iterations.some((each, place) => each !== this.state.iterations[place]) ||
      gate !== this.state.gate;

    return changed
      ? this.with({
          seed: seed.replay.is(replayId)
            ? { ...seed, replay: seedReplay }
            : seed,
          stage: this.stageHolding(heldOut),
          iterations,
          gate,
        })
      : this;
  }

  replayStarted(replayId: ReplayId): Search {
    const { seed } = this.state;
    const seedReplay = seed.replay.is(replayId)
      ? seed.replay.asStarted()
      : seed.replay;
    const heldOut = this.heldOut.map((each) => {
      const replay = each.replay.is(replayId)
        ? each.replay.asStarted()
        : each.replay;

      return replay === each.replay ? each : { ...each, replay };
    });
    const iterations = this.state.iterations.map((each) =>
      each.replayStarted(replayId),
    );
    const gate =
      this.state.gate?.replayChanged(replayId, (replay) =>
        replay.asStarted(),
      ) ?? null;
    const changed =
      seedReplay !== seed.replay ||
      heldOut.some((each, place) => each !== this.heldOut[place]) ||
      iterations.some((each, place) => each !== this.state.iterations[place]) ||
      gate !== this.state.gate;

    return changed
      ? this.with({
          seed: { ...seed, replay: seedReplay },
          stage: this.stageHolding(heldOut),
          iterations,
          gate,
        })
      : this;
  }

  // drops: for a pattern search, how far each candidate's searched replays cut the pattern.
  heldOutFrom(
    scores: SearchScores,
    replayIds: () => ReplayId,
    at: Date,
    drops: ReadonlyMap<string, PatternDrop> | null = null,
  ): Search {
    const { stage } = this.state;

    if (stage.kind !== 'holding-out' || stage.heldOut.length > 0) {
      throw new InvalidSearchError(
        'can hold out its candidates only once, after searching stops',
      );
    }
    if (
      !scores.seed.candidateId.equals(this.state.seed.candidateId) ||
      !scores.seed.replayId.equals(this.state.seed.replay.replayId)
    ) {
      throw new InvalidSearchError(
        'holds out by the scores of its own replays',
      );
    }

    const { objective } = this.state;
    const finished = (candidateId: CandidateId): boolean =>
      this.proposals.some(
        (proposal) =>
          proposal.candidateId.equals(candidateId) &&
          proposal.replay.hasFinished,
      );
    // A search that proposes for a canary holds out what it found, for more control tasks to bound its loss on.
    const chosen = this.state.aim?.provesOnCanary
      ? rankedOf(
          scores.candidates.filter((each) => finished(each.candidateId)),
          'success',
        )
      : objective === 'pattern'
        ? this.ladderPassed(
            patternHeldOutOf(scores, drops ?? new Map(), finished),
          )
        : rankedOf(
            frontierOf([scores.seed, ...scores.candidates], objective).filter(
              (each) =>
                !each.seed &&
                (objective === 'success' || isCheaper(each.costAgainstSeed)) &&
                finished(each.candidateId),
            ),
            objective,
          );
    const funded = chosen.slice(0, this.heldOutFunded);

    const heldOut = funded.map((each) => ({
      candidateId: each.candidateId,
      replay: SearchReplay.planned(replayIds()),
    }));
    // A candidate passed the screen: the evidence pack is frozen, and only tasks after now can gate it.
    const { gate } = this.state;

    return this.with({
      stage: { ...stage, heldOut },
      gate: gate && heldOut.length > 0 ? gate.frozenAt(at) : gate,
    })
      .planning(heldOut.map((each) => each.replay.replayId))
      .heldOutAt(at);
  }

  // On a cost ladder, only the rung that passed is held out: a rung over the regression limit cannot pass, and holding it out would split the gate's alpha.
  private ladderPassed<Ranked extends { readonly candidateId: CandidateId }>(
    ranked: readonly Ranked[],
  ): readonly Ranked[] {
    const passed = (each: Ranked) =>
      this.proposals.some(
        (proposal) =>
          proposal.candidateId.equals(each.candidateId) &&
          proposal.improved === true,
      );

    return this.stepsDownTheLadder ? ranked.filter(passed) : ranked;
  }

  // It waits for new tasks to gate its candidates on: before it finished, or after, when its own tasks could not decide gate (a).
  get waitsForGateTasks(): boolean {
    const { stage, gate } = this.state;

    return (
      stage.kind === 'waiting' ||
      (stage.kind === 'finished' &&
        stage.pick === null &&
        gate?.collects === true)
    );
  }

  // New live tasks the pattern showed on since the evidence pack was frozen.
  gateTasksFound(tasks: readonly GateTask[]): Search {
    const { gate } = this.state;

    if (!this.waitsForGateTasks || !gate) {
      throw new InvalidSearchError(
        'records gate tasks only while it waits for them',
      );
    }

    const found = gate.found(tasks);

    return found === gate ? this : this.with({ gate: found });
  }

  // The first gate tasks to replay the seed on while the rest come, when as few as the smaller bar of gate (a) could decide it; null once probed, or when no fewer could.
  get gateProbeTasks(): readonly GateTask[] | null {
    const { gate } = this.state;

    if (
      !this.waitsForGateTasks ||
      !gate?.collects ||
      gate.probe !== null ||
      gate.hasEnough
    ) {
      return null;
    }

    const bar = everyRepeatBarOf({
      needed: gate.signNeeded,
      repeats: GATE_REPEATS,
      atMost: gate.isReopened ? gate.keep.length : this.heldOut.length,
    });

    return bar !== null && gate.tasks.length >= bar
      ? gate.tasks.slice(0, bar)
      : null;
  }

  // tasks: the probed gate tasks the replay set holds now, with its run of each.
  gateProbed(tasks: readonly GateTask[], replayId: ReplayId): Search {
    const { gate, budget } = this.state;

    if (!this.waitsForGateTasks || !gate) {
      throw new InvalidSearchError(
        'probes its gate tasks only while it waits for them',
      );
    }

    const replay = SearchReplay.planned(
      replayId,
      budget.repeatedCost(this.perRunCost, tasks.length, GATE_REPEATS),
    );

    return this.with({ gate: gate.probed(tasks, replay) }).planning([replayId]);
  }

  // Whether the seed showed the pattern on every repeat of the probed tasks: if so, gate (a) needs only them.
  gateProbeRead(everyRepeat: boolean): Search {
    const { gate } = this.state;

    if (!this.waitsForGateTasks || !gate) {
      throw new InvalidSearchError(
        'reads its gate probe only while it waits for tasks',
      );
    }

    return this.with({ gate: gate.probeRead(everyRepeat) });
  }

  // tasks: the gate tasks the replay set holds now, with its run of each. The best candidates the money left holds out on them, and always the best one; a reopened gate replays the candidates it kept, on money of its own.
  gatedOn(
    tasks: readonly GateTask[],
    replayIds: () => ReplayId,
    at: Date,
  ): Search {
    const { stage, gate, budget } = this.state;

    if (!this.waitsForGateTasks || !gate) {
      throw new InvalidSearchError(
        'replays its gate tasks only while it waits for them',
      );
    }
    if (!gate.isEnough(tasks)) {
      throw new InvalidSearchError(
        `replays at least ${gate.needed} gate tasks, not ${tasks.length}`,
      );
    }

    // As many as it kept money for, the first found; on the smaller bar, the probed ones against the probe, while the set still holds their runs.
    const { probe } = gate;
    const onProbe =
      probe !== null &&
      gate.onEveryRepeat &&
      probe.tasks.every((each) =>
        tasks.some(
          (task) =>
            task.taskId.equals(each.taskId) && task.runId.equals(each.runId),
        ),
      );
    const replayed = onProbe ? probe.tasks : tasks.slice(0, gate.needed);

    const left = this.committed
      .plus(this.oracleReserve)
      .leftUnder(budget.runCeiling);
    const cost = budget.repeatedCost(
      this.perRunCost,
      replayed.length,
      GATE_REPEATS,
    );
    const seeds = onProbe ? 0 : 1;
    const fits =
      cost.amount > 0
        ? Math.floor(left.amount / cost.amount) - seeds
        : this.heldOut.length;
    const gated = gate.isReopened
      ? gate.keep.map((candidateId) => ({ candidateId }))
      : this.heldOut.slice(0, Math.max(1, Math.min(fits, this.heldOut.length)));
    const share = left.scaled(1, gated.length + seeds);
    const ceiling = gate.isReopened || cost.isWithin(share) ? cost : share;
    const seed = onProbe
      ? probe.replay
      : SearchReplay.planned(replayIds(), ceiling);
    const replays = gated.map((each) => ({
      candidateId: each.candidateId,
      replay: SearchReplay.planned(replayIds(), ceiling),
    }));
    const replaying = this.with({
      gate: gate.replaying(replayed, seed, replays),
      ...(stage.kind === 'waiting'
        ? {
            stage: {
              ...stage,
              kind: SEARCH_LIFECYCLE.next('gate', stage.kind),
            },
          }
        : {}),
    }).planning([
      ...(onProbe ? [] : [seed.replayId]),
      ...replays.map((each) => each.replay.replayId),
    ]);

    return stage.kind === 'waiting' ? replaying.heldOutAt(at) : replaying;
  }

  // Too few gate tasks came within the wait: the search ends, or a finished one picks, saying it could not prove the fix.
  // replayable: the gate tasks the replay set holds once it was refreshed for them, and those it would take in with the refreshes to come; a task whose run is gone is none of them.
  gateTimedOut(
    at: Date,
    replayable: readonly GateTask[] = this.state.gate?.tasks ?? [],
  ): Search {
    const { stage, gate } = this.state;

    if (!gate?.timedOut(at, replayable) || !this.waitsForGateTasks) {
      return this;
    }

    const closed = this.with({ gate: gate.closedWith(replayable) });

    return stage.kind === 'waiting'
      ? closed.endedAs('finish', stage.stopReason, at)
      : closed.gateSettled();
  }

  // Ended without its gate tasks: too few came within the wait.
  get gateShort(): boolean {
    const { gate } = this.state;

    return (
      this.state.stage.kind === 'finished' &&
      gate !== null &&
      gate.isClosed &&
      gate.stoppedFor === null &&
      !gate.hasReplayed
    );
  }

  /**
   * A finished search whose own tasks could not decide gate (a) for candidates
   * that passed everything else keeps them, and waits for new tasks to gate
   * them on, once. A decline of them it made before this rule is taken back.
   */
  gateReopened(
    terms: { readonly needed: number; readonly waitDays: number },
    keep: readonly CandidateId[],
    at: Date,
  ): Search {
    const { stage, aim, gate } = this.state;

    if (
      stage.kind !== 'finished' ||
      aim === null ||
      aim.provesOnCanary ||
      gate?.isReopened === true ||
      gate?.isPending === true ||
      (stage.pick !== null &&
        (stage.pick.outcome !== 'declined' ||
          (stage.pick.reason !== 'pattern-not-proven' &&
            stage.pick.reason !== 'inconclusive' &&
            stage.pick.reason !== 'pull-request-open' &&
            stage.pick.reason !== 'superseded'))) ||
      !keep.every((candidate) =>
        this.proposals.some((each) => each.candidateId.equals(candidate)),
      )
    ) {
      throw new InvalidSearchError(
        'reopens gate (a) once, for candidates it proposed, when its own tasks could not decide it',
      );
    }

    return this.with({
      stage: { ...stage, pick: null },
      gate: SearchGate.reopened({ ...terms, keep, at, earlier: gate }),
    });
  }

  // A decline as not proven from before an undecided gate (a) was told apart, said again as the pick now reads it; no one is told twice.
  declineRestated(pick: SearchPick, at: Date): Search {
    const { stage } = this.state;

    if (
      stage.kind !== 'finished' ||
      stage.pick?.outcome !== 'declined' ||
      stage.pick.reason !== 'pattern-not-proven' ||
      pick.outcome !== 'declined'
    ) {
      throw new InvalidSearchError(
        'restates only a decline as not proven, as another decline',
      );
    }

    return this.with({ stage: { ...stage, pick: { ...pick, decidedAt: at } } });
  }

  // Proposed for a canary: by its aim, because gate (a) could not be decided and the pattern comes too rarely to wait for, or because gate (b) had too few held-out tasks to tell (R10-31).
  get goesToCanary(): boolean {
    const { pick } = this;

    return (
      this.state.aim?.provesOnCanary === true ||
      (pick?.outcome === 'picked' && pick.forCanary === true)
    );
  }

  // It goes on to a canary or a person only because gate (b) had too few held-out tasks to tell (R10-31).
  get controlUntold(): boolean {
    const { pick } = this;

    return pick?.outcome === 'picked' && pick.controlUntold === true;
  }

  private gateSettled(): Search {
    this.record(new SearchGateSettled(this.id, this.workspaceId));

    return this;
  }

  // Stops it while it runs. One that finished and gates again stays finished: its gate closes and it declines, as a part of its replays proves nothing.
  private stoppedFor(why: GateStop, at: Date): Search {
    if (this.isActive) {
      return this.cutShort(why, at);
    }

    const { gate } = this.state;

    return gate && this.gatesAgain
      ? this.with({ gate: gate.stopped(why) })
          .picked({ outcome: 'declined', reason: 'inconclusive' }, at)
          .gateSettled()
      : this;
  }

  turnOff(at: Date): Search {
    return this.stoppedFor('turned-off', at);
  }

  stop(at: Date, by: ChangeActor): Search {
    if (!this.runsReplays) {
      throw new SearchEndedError(this.id.value);
    }

    const stopped = this.stoppedFor('requested', at);

    stopped.record(
      new SearchStopRequested(
        this.id,
        this.teamId,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return stopped;
  }

  // A scheduled search no person asked anything of gives the station to a pattern's search: at once, or once its seed measured the calibration it was started for, which the pattern's search then uses.
  get givesWayToPattern(): 'now' | 'once-calibrated' | null {
    const { trigger, calibrates, seed, asks } = this.state;

    if (
      trigger !== 'schedule' ||
      !isStillSearching(this.state.stage.kind) ||
      this.requested.length > 0 ||
      asks.length > 0
    ) {
      return null;
    }

    return calibrates && !seed.replay.hasEnded ? 'once-calibrated' : 'now';
  }

  supersededByPattern(at: Date): Search {
    return this.givesWayToPattern === 'now'
      ? this.cutShort('superseded', at)
      : this;
  }

  // The candidates and asks of these names are no longer wanted. A search started only for them stops; one that searches for more goes on.
  withdrawn(names: readonly string[], at: Date, by: ChangeActor): Search {
    const asked = [...this.requested, ...this.state.asks];

    return this.runsReplays &&
      this.state.trigger === 'request' &&
      asked.length > 0 &&
      asked.every((each) => names.includes(each.name.value))
      ? this.stop(at, by)
      : this;
  }

  // at: when it decided, kept on the pick, so a pick made long after its search ended is placed right among the station's results (R11-P1-105).
  picked(pick: SearchPick, at: Date | null = null): Search {
    const { stage } = this.state;

    if (stage.kind !== 'finished' || stage.pick !== null) {
      throw new InvalidSearchError(
        'picks a candidate once, after it has finished',
      );
    }
    if (
      pick.outcome === 'picked' &&
      !this.proposals.some((each) => each.candidateId.equals(pick.candidateId))
    ) {
      throw new InvalidSearchError('picks only a candidate it proposed');
    }
    const left = pick.outcome === 'declined' ? pick.leftToAPerson : undefined;

    if (left && !this.proposals.some((each) => each.candidateId.equals(left))) {
      throw new InvalidSearchError(
        'leaves to a person only a candidate it proposed',
      );
    }
    if (
      pick.proofs?.some(
        (proof) =>
          !this.proposals.some((each) =>
            each.candidateId.equals(proof.candidateId),
          ),
      )
    ) {
      throw new InvalidSearchError('proves only candidates it proposed');
    }

    const routed = routedPickOf(
      at === null ? pick : { ...pick, decidedAt: at },
      this.state.aim?.provesOnCanary === true,
    );
    const recorded = this.with({ stage: { ...stage, pick: routed } });

    recorded.record(
      routed.outcome === 'picked'
        ? new SearchCandidatePicked(
            this.id,
            this.workspaceId,
            routed.candidateId,
          )
        : new SearchPickDeclined(this.id, this.workspaceId, routed.reason),
    );

    return recorded;
  }

  // Its pick declined only because another config pull request was open at its station: it picks again once that one merged or closed (R11-P1-104).
  get waitsForPullRequest(): boolean {
    const { stage } = this.state;

    return (
      stage.kind === 'finished' &&
      stage.pick?.outcome === 'declined' &&
      stage.pick.reason === 'pull-request-open'
    );
  }

  get stationSearchRead(): StationSearchRead {
    return {
      searchId: this.id,
      stationId: this.station.stationId,
      pattern: this.state.aim?.code ?? null,
      objective: this.state.objective,
      state: this.current,
      pick: this.pick,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
    };
  }

  // Its pick that waited for another config pull request ended as superseded (R11-P1-104).
  get isSuperseded(): boolean {
    const { stage } = this.state;

    return (
      stage.kind === 'finished' &&
      stage.pick?.outcome === 'declined' &&
      stage.pick.reason === 'superseded'
    );
  }

  /**
   * The pick again, once the config pull request it waited for merged or
   * closed, on the live config as it is now (waitedPickOf). A pick ended as
   * superseded before R11-P1-105 is made again too when no other search of
   * the station has a newer result (waitTurnOf). A pick that still waits
   * changes nothing, and one ended as superseded waits again, told to no one
   * twice; any other is recorded and told as a first pick is.
   */
  repicked(pick: SearchPick, live: WaitedLive | null, at: Date): Search {
    const { stage } = this.state;

    if (
      stage.kind !== 'finished' ||
      !(this.waitsForPullRequest || this.isSuperseded)
    ) {
      throw new InvalidSearchError(
        'picks again only while its pick waits for another config pull request, or ended as superseded',
      );
    }
    if (pick.outcome === 'declined' && pick.reason === 'pull-request-open') {
      if (!this.waitsForPullRequest) {
        return this.with({
          stage: { ...stage, pick: { ...pick, decidedAt: at } },
        });
      }
      if (stage.pick?.repickFailure === undefined) {
        return this;
      }

      // Made again without an error: it fails no more.
      const { repickFailure: _cleared, ...waiting } = stage.pick;

      return this.with({ stage: { ...stage, pick: waiting } });
    }

    const again = waitedPickOf(pick, this.state.seed.fingerprint, live);

    return this.with({ stage: { ...stage, pick: null } }).picked(
      again.outcome === 'picked' ? { ...again, repicked: true } : again,
      at,
    );
  }

  // The config pull request of a pick made again exists: the pick is no result to come any more (R11-P1-105).
  pickOpened(): Search {
    const { stage } = this.state;

    if (
      stage.kind !== 'finished' ||
      stage.pick?.outcome !== 'picked' ||
      !stage.pick.repicked
    ) {
      return this;
    }

    const { repicked: _repicked, ...opened } = stage.pick;

    return this.with({ stage: { ...stage, pick: opened } });
  }

  // A pick superseded before R11-P1-105 that another search outranks after all: it gets the time this is known, so it is not looked at again (waitTurnOf).
  supersededConfirmed(at: Date): Search {
    const { stage } = this.state;

    if (
      stage.kind !== 'finished' ||
      !this.isSuperseded ||
      stage.pick?.decidedAt !== undefined
    ) {
      return this;
    }

    return this.with({
      stage: { ...stage, pick: stage.pick && { ...stage.pick, decidedAt: at } },
    });
  }

  // A pick that waits for another config pull request ends once another search of the station has a newer result (waitTurnOf).
  superseded(at: Date): Search {
    return this.waitEnded('superseded', at);
  }

  /**
   * A pick that waits could not be made again: an error stopped it. It stays
   * a result to come for its station while it fails for less than 3 days, or
   * 14 days while each error clears by itself (lasting false); then it ends,
   * so the station takes new searches again (R11-P1-105).
   */
  repickFailed(at: Date, lasting: boolean): Search {
    const { stage } = this.state;

    if (
      stage.kind !== 'finished' ||
      !(this.waitsForPullRequest || this.isSuperseded)
    ) {
      throw new InvalidSearchError(
        'fails to pick again only a pick that waits for another config pull request, or ended as superseded',
      );
    }

    const failure = repickFailureOf(stage.pick?.repickFailure, at, lasting);
    const failing = (since: Date | undefined, ms: number) =>
      since !== undefined && at.getTime() - since.getTime() >= ms;

    return failing(failure.lastingSince, REPICK_FAILING_MS) ||
      failing(failure.since, REPICK_CLEARING_MS)
      ? this.with({
          stage: {
            ...stage,
            pick: {
              outcome: 'declined',
              reason: 'pull-request-open',
              ...(stage.pick?.proofs ? { proofs: stage.pick.proofs } : {}),
            },
          },
        }).waitEnded('repick-failed', at)
      : this.with({
          stage: {
            ...stage,
            pick: stage.pick && { ...stage.pick, repickFailure: failure },
          },
        });
  }

  private waitEnded(reason: 'superseded' | 'repick-failed', at: Date): Search {
    const { stage } = this.state;

    if (stage.kind !== 'finished' || !this.waitsForPullRequest) {
      throw new InvalidSearchError(
        'ends only a pick that waits for another config pull request',
      );
    }

    const ended = this.with({
      stage: {
        ...stage,
        pick: {
          outcome: 'declined',
          reason,
          decidedAt: at,
          ...(stage.pick?.proofs ? { proofs: stage.pick.proofs } : {}),
        },
      },
    });

    ended.record(new SearchPickDeclined(this.id, this.workspaceId, reason));

    return ended;
  }

  // A person takes the best candidate the pick left to a person, so its config pull request opens. Its proof holds only on the seed it was measured against, so the station's live config must still be that seed.
  leftCandidateTaken(
    by: ChangeActor,
    live: StationFingerprint | null,
    at: Date,
  ): Search {
    const { stage } = this.state;
    const pick = stage.kind === 'finished' ? stage.pick : null;
    const candidateId =
      pick?.outcome === 'declined' ? pick.leftToAPerson : undefined;

    if (
      stage.kind !== 'finished' ||
      pick?.outcome !== 'declined' ||
      !candidateId ||
      !this.proposals.some((each) => each.candidateId.equals(candidateId))
    ) {
      throw new NoLeftCandidateError();
    }
    if (!live?.equals(this.state.seed.fingerprint)) {
      throw new LiveConfigChangedError();
    }

    const taken = this.with({
      stage: {
        ...stage,
        pick: routedPickOf(
          {
            outcome: 'picked',
            candidateId,
            decidedAt: at,
            ...(pick.proofs ? { proofs: pick.proofs } : {}),
          },
          this.state.aim?.provesOnCanary === true,
        ),
      },
    });

    taken.record(
      new SearchCandidatePicked(this.id, this.workspaceId, candidateId, by),
    );

    return taken;
  }

  // A pick withdrawn because another config pull request opened at its station first waits for that one (R11-P1-104).
  pickWithdrawn(reason: SearchPickDecline, at: Date | null = null): Search {
    const { stage } = this.state;

    if (stage.kind !== 'finished' || stage.pick?.outcome !== 'picked') {
      throw new InvalidSearchError('withdraws only a pick it made');
    }

    const withdrawn = this.with({
      stage: {
        ...stage,
        pick: {
          outcome: 'declined',
          reason,
          proofs: stage.pick.proofs,
          ...(at === null ? {} : { decidedAt: at }),
        },
      },
    });

    withdrawn.record(new SearchPickDeclined(this.id, this.workspaceId, reason));

    return withdrawn;
  }

  // The team set another judge: what the seed was judged by no longer ranks anything, so the search stops.
  judgeChanged(at: Date): Search {
    return this.stoppedFor('judge-changed', at);
  }

  stationLeft(at: Date): Search {
    return this.stoppedFor('station-gone', at);
  }

  delete(): Search {
    const deleted = new Search(this.state, true);

    deleted.inheritEvents(this);
    deleted.record(
      new SearchDeleted(this.id, this.workspaceId, this.activeRun),
    );

    return deleted;
  }

  private get whatChanged() {
    return {
      resource: 'replay-search' as const,
      id: this.id.value,
      key: this.id.value,
    };
  }

  private get lastIteration(): SearchIteration | null {
    return this.state.iterations[this.state.iterations.length - 1] ?? null;
  }

  private proposingIn(run: RunId): SearchIteration {
    const iteration = this.iterationOf(run);

    if (
      this.state.stage.kind !== 'searching' ||
      !iteration ||
      !iteration.ownsActiveRun
    ) {
      throw new SearchIterationClosedError(run.value);
    }
    if (iteration.reflects) {
      throw new SearchReflectingError();
    }
    if (!iteration.mayPropose(this.state.budget.perIteration)) {
      throw new SearchProposalsExhaustedError(this.state.budget.perIteration);
    }

    return iteration;
  }

  private changingIteration(
    run: RunId,
    change: (iteration: SearchIteration) => SearchIteration,
  ): Search {
    const changes = this.state.iterations.map((each) => ({
      each,
      next: each.ran(run) ? change(each) : null,
    }));
    const iterations = changes.map(({ each, next }) => next ?? each);
    const changed = changes.reduce(
      (was, { each, next }) => (next === null ? was : next !== each),
      false,
    );

    return changed ? this.with({ iterations }) : this;
  }

  private get searching(): Search {
    return this.with({
      stage: {
        kind: SEARCH_LIFECYCLE.next('search', this.state.stage.kind),
        requests: this.requests,
      },
    });
  }

  private searchingAt(at: Date, runIds: () => RunId): Search {
    const searching = this.searching;

    return searching.hasRequests || searching.affordsIteration
      ? searching.wantingIteration(runIds, 'propose')
      : searching.ranItsCourse('ceiling-reached', at);
  }

  private get affordsIteration(): boolean {
    return this.affordsIterationAfter(this.ceilingSplit.agentRun);
  }

  // Whether one more agent run, and a candidate on as many tasks as a comparison needs, fit beside what is committed.
  private affordsIterationAfter(agentRuns: Money): boolean {
    const candidate = this.candidateMinimum;

    return this.committed
      .plus(this.reserved)
      .plus(this.heldOutReserve)
      .plus(agentRuns)
      .plus(candidate)
      .plus(this.judgingOf(candidate))
      .isWithin(this.state.budget.runCeiling);
  }

  private advancedAt(at: Date, runIds: () => RunId): Search {
    const last = this.lastIteration;

    if (this.state.stage.kind !== 'searching' || !last?.isClosed) {
      return this;
    }
    if (last.reflects) {
      return this.reflectedAt(last, at, runIds);
    }
    if (this.state.iterations.length >= this.iterationLimit) {
      return this.ranItsCourse('iterations-spent', at);
    }
    if (this.hasRequests) {
      return this.wantingIteration(runIds, 'propose');
    }
    if (this.asksWait && this.affordsIteration) {
      return this.wantingIteration(runIds, 'propose');
    }
    if (this.stalls) {
      return this.roomToReflect
        ? this.wantingIteration(runIds, 'reflect')
        : this.ranItsCourse('stalled', at);
    }
    if (!this.affordsIteration) {
      return this.ranItsCourse('ceiling-reached', at);
    }

    return this.wantingIteration(runIds, 'propose');
  }

  // One agent iteration proposes the change a canary tries, also once a quiet station's seed found only a canary can prove it.
  get iterationLimit(): number {
    return this.state.aim?.provesOnCanary ? 1 : this.state.budget.iterations;
  }

  private get hasRequests(): boolean {
    return this.requests.length > 0;
  }

  private get roomToReflect(): boolean {
    const { budget, iterations } = this.state;
    const agentRun = this.ceilingSplit.agentRun;

    return (
      budget.iterations - iterations.length >= REFLECTION_AND_ONE_MORE &&
      this.affordsIterationAfter(agentRun.plus(agentRun))
    );
  }

  private get stalls(): boolean {
    const recent = this.state.iterations.slice(-STALLED_AFTER);

    return (
      recent.length === STALLED_AFTER &&
      recent.every((each) => each.cameToNothing)
    );
  }

  private reflectedAt(
    reflection: SearchIteration,
    at: Date,
    runIds: () => RunId,
  ): Search {
    const stalledAs: ReflectionResult | null =
      reflection.result ??
      (reflection.foundConfigCause
        ? null
        : reflection.causes.length === 0 && reflection.current === 'failed'
          ? 'did-not-run'
          : 'no-config-cause');
    const next =
      this.state.iterations.length >= this.iterationLimit
        ? this.ranItsCourse(stalledAs ? 'stalled' : 'iterations-spent', at)
        : this.hasRequests || (this.asksWait && this.affordsIteration)
          ? this.wantingIteration(runIds, 'propose')
          : stalledAs
            ? this.ranItsCourse('stalled', at)
            : this.affordsIteration
              ? this.wantingIteration(runIds, 'propose')
              : this.ranItsCourse('ceiling-reached', at);
    const outcome =
      stalledAs ??
      (next.state.stage.kind === 'searching' ? 'continued' : 'ceiling-reached');
    return next.with({
      iterations: next.state.iterations.map((each) =>
        each.number === reflection.number ? each.concluded(outcome) : each,
      ),
    });
  }

  private wantingIteration(
    runIds: () => RunId,
    kind: AgentIterationKind,
  ): Search {
    const number = this.state.iterations.length + 1;
    const iteration =
      kind === 'propose' && this.requests.length > 0
        ? SearchIteration.requested(number)
        : SearchIteration.wanted(number, runIds(), kind);
    const wanting = this.with({
      iterations: [...this.state.iterations, iteration],
    });

    wanting.record(
      new SearchIterationRequested(
        this.id,
        this.workspaceId,
        number,
        iteration.runId,
      ),
    );

    return wanting;
  }

  private ranItsCourse(stopReason: SearchCourseStopReason, at: Date): Search {
    if (!this.proposals.some((each) => each.replay.hasFinished)) {
      return this.endedAs('finish', stopReason, at);
    }

    const holdingOut = this.with({
      stage: {
        kind: SEARCH_LIFECYCLE.next('holdOut', this.state.stage.kind),
        stopReason,
        heldOut: this.heldOut,
        dropped: this.droppedRequests,
      },
    });

    holdingOut.record(new SearchHoldingOutRequested(this.id, this.workspaceId));

    return holdingOut;
  }

  private heldOutAt(at: Date): Search {
    const { stage, gate } = this.state;

    if (
      stage.kind !== 'holding-out' ||
      !stage.heldOut.every((each) => each.replay.hasEnded) ||
      gate?.replaysEnded === false
    ) {
      return this;
    }

    return gate?.collects
      ? this.with({
          stage: { ...stage, kind: SEARCH_LIFECYCLE.next('wait', stage.kind) },
        })
      : this.endedAs('finish', stage.stopReason, at);
  }

  private cutShort(stopReason: SearchCutShort, at: Date): Search {
    return this.endedAs('stop', stopReason, at);
  }

  private endedAs(
    event: SearchEndEvent,
    stopReason: SearchStopReason,
    at: Date,
  ): Search {
    const { kind } = this.state.stage;
    const end = {
      stopReason,
      heldOut: this.heldOut,
      dropped: this.droppedRequests,
      endedAt: at,
    };
    const stage: SearchStage =
      event === 'finish'
        ? { ...end, kind: SEARCH_LIFECYCLE.next(event, kind), pick: null }
        : { ...end, kind: SEARCH_LIFECYCLE.next(event, kind) };
    const runToCancel = this.activeRun;
    const stopping = this.unendedReplays.filter(
      (each) => !this.keepsSeedAfter(stopReason, each),
    );
    const ended = this.with({ stage });

    ended.record(
      new SearchEnded(
        this.id,
        this.workspaceId,
        stage.kind,
        stopReason,
        runToCancel,
        stopping,
      ),
    );

    return ended;
  }

  private planning(replayIds: readonly ReplayId[]): Search {
    if (replayIds.length > 0) {
      this.record(
        new SearchReplaysPlanned(
          this.id,
          this.workspaceId,
          replayIds,
          this.station.lineId,
        ),
      );
    }

    return this;
  }

  private get stopped(): SearchStopped | null {
    const { stage } = this.state;

    return stage.kind === 'seeding' || stage.kind === 'searching'
      ? null
      : stage;
  }

  private stageHolding(heldOut: readonly HeldOutReplay[]): SearchStage {
    const { stage } = this.state;

    return stage.kind === 'seeding' || stage.kind === 'searching'
      ? stage
      : { ...stage, heldOut };
  }

  private stageRequesting(requests: readonly SearchRequest[]): SearchStage {
    const { stage } = this.state;

    return stage.kind === 'seeding' || stage.kind === 'searching'
      ? { ...stage, requests }
      : stage;
  }

  private get droppedRequests(): readonly SearchRequest[] {
    return [...this.dropped, ...this.requests];
  }

  private with(part: Partial<State>): Search {
    const next = new Search({ ...this.state, ...part }, this.isDeleted);

    next.inheritEvents(this);

    return next;
  }
}
