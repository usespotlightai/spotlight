import type { HashPort } from '@replays/application/ports/hash.port';
import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import type { SearchNoticesPort } from '@replays/application/ports/search-notices.port';
import type {
  StationTheme,
  StationThemesPort,
} from '@replays/application/ports/station-themes.port';
import {
  HELD_FOR_SENT_BACK,
  keptLine,
} from '@replays/application/rendering/judge-proposal-body';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import { resultPendingAt } from '@replays/application/services/result-pending';
import type {
  SearchMonth,
  SearchMonths,
} from '@replays/application/services/search-months.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import {
  type AddedClaim,
  type HardenedClaim,
  JudgeProposal,
  type KeptClaim,
  type Reading,
  type RemovedClaim,
  type TightenedClaim,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import {
  owesOwnWork,
  ownWorkReadOf,
} from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { HeldJudgeProposalOutdatedError } from '@replays/domain/exceptions/held-judge-proposal-outdated.error';
import { JudgeProposalExistsError } from '@replays/domain/exceptions/judge-proposal-exists.error';
import { JudgeProposalVersionConflictError } from '@replays/domain/exceptions/judge-proposal-version-conflict.error';
import { NoHeldJudgeProposalError } from '@replays/domain/exceptions/no-held-judge-proposal.error';
import { NoJudgeDraftError } from '@replays/domain/exceptions/no-judge-draft.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { JudgeBudgetWaitRepository } from '@replays/domain/repositories/judge-budget-wait.repository';
import type { JudgeProposalRepository } from '@replays/domain/repositories/judge-proposal.repository';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { settledReadingOf } from '@replays/domain/services/calibration-status';
import {
  type ClaimEffect,
  claimSelectionOf,
} from '@replays/domain/services/claim-change-selection';
import { claimFlipsOf } from '@replays/domain/services/claim-flips';
import {
  type CorrectionTheme,
  claimsToHoldOf,
  enforcementOf,
  missingClaimsOf,
} from '@replays/domain/services/judge-claim-themes';
import { claimsToTightenOf } from '@replays/domain/services/judge-claim-tightening';
import {
  draftChanges,
  draftsChange,
  type FailedAcceptedRun,
  type JudgeDraft,
  judgeDraftOf,
  themeRefOf,
} from '@replays/domain/services/judge-draft';
import {
  MARKS_AWAITED_FOR_MS,
  marksEstimateOf,
} from '@replays/domain/services/judge-marks';
import {
  judgedTwiceOf,
  selfAgreementWith,
} from '@replays/domain/services/judge-self-agreement';
import {
  type AddedMarks,
  rejudgedReadingOf,
} from '@replays/domain/services/rejudged-calibration';
import type {
  CalibrationFigures,
  CalibrationOriginals,
} from '@replays/domain/services/replay-calibration';
import { fitsMonth } from '@replays/domain/services/search-month';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { DeclinedJudgeClaim } from '@replays/domain/value-objects/declined-judge-claim';
import {
  JudgeBudgetWait,
  type JudgeBudgetWaitKind,
} from '@replays/domain/value-objects/judge-budget-wait.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  PROPOSAL_ATTEMPTS,
  type ProposalMarkIndex,
} from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { MAX_CLAIMS } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const SWEEP_MS = 60 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

// The advice that a proposal is held stays until the hold ends.
const HELD_ABOUT = 'judge-claims-held';

const removalPoint = (each: RemovedClaim): string =>
  `Remove “${each.claim}”: replays of accepted work failed it ${each.failed} times, and no one corrects work for it.`;

const waitOn = (
  kind: JudgeBudgetWaitKind,
  set: ReplaySet,
  estimate: Money,
  month: SearchMonth,
  at: Date,
): JudgeBudgetWait =>
  JudgeBudgetWait.of({
    station: set.station,
    kind,
    estimate,
    committed: month.tally.search,
    ceiling: month.ceilings.search,
    sized: month.ceilings.sizedFrom !== null,
    at,
  });

interface ToMark {
  readonly run: RunId;
  readonly position: number;
  readonly judgedTwice: boolean;
  readonly reference: RunId;
  readonly referenceStacks: readonly string[];
}

// What a person can take instead of a judge search: the draft, the last take of it and its config pull request, and whether a person can take it now.
export interface StationDraft {
  readonly draft: JudgeDraft<StationTheme>;
  readonly taken: JudgeProposal | null;
  readonly pullRequest: ConfigPullRequest | null;
  // False while it changes no claim, while its take is alive, or while another config pull request is open at the station.
  readonly proposable: boolean;
}

// The drafts people took from this evidence, and the evidence of a new take.
interface DraftTake {
  readonly taken: JudgeProposal | null;
  readonly pullRequest: ConfigPullRequest | null;
  readonly evidence: string;
  // A take whose pull request failed to open, or is gone, lets a person take the draft again.
  readonly retakable: boolean;
}

interface DraftBasis {
  readonly draft: JudgeDraft<StationTheme>;
  readonly evidence: string;
  readonly replay: Replay;
  readonly figures: CalibrationFigures;
  readonly fingerprint: StationFingerprint;
  readonly rubricVersion: RubricVersion | null;
  readonly judge: {
    readonly claims: readonly string[];
    readonly passThreshold: number;
    readonly mustHold: readonly string[];
  };
  readonly view: StationView;
}

interface Plan {
  readonly added: readonly AddedClaim[];
  readonly removed: readonly RemovedClaim[];
  readonly kept: readonly KeptClaim[];
  readonly hardened: readonly HardenedClaim[];
  readonly tightened: readonly TightenedClaim[];
}

// Proposes judge claims from what people correct, and rewrites of the claims the judge marks differently twice; proves them on the station's calibration replays, and opens a config pull request when they move the reading toward live or make the judge agree with itself more often.
export class JudgeProposals implements PendingJobsPort {
  readonly name = 'Proposing judge claims';

  #sweptAt: number | null = null;

  constructor(
    private readonly proposals: JudgeProposalRepository,
    private readonly sets: ReplaySetRepository,
    private readonly replays: ReplayRepository,
    private readonly calibrations: Pick<
      ReplayCalibrations,
      'statusOf' | 'standard'
    >,
    private readonly uncorrected: Pick<UncorrectedRuns, 'among'>,
    private readonly configs: Pick<StationConfigs, 'live'>,
    private readonly themes: StationThemesPort,
    private readonly months: Pick<SearchMonths, 'ceilingsOf' | 'locked'>,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly searches: SearchRepository,
    private readonly judgings: ChangeJudgingRepository,
    private readonly lines: LinesPort,
    private readonly notices: SearchNoticesPort,
    private readonly hash: HashPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly healths: Pick<SetHealths, 'judgeOf'>,
    private readonly enabled: boolean,
    private readonly ownWork: Pick<OwnWorkJudgmentRepository, 'ofReplays'>,
    private readonly waits: JudgeBudgetWaitRepository,
    private readonly requests: Pick<RequestChangeJudging, 'requeue'>,
  ) {}

  // Hourly, so a pattern that surfaced or a pull request that closed is seen.
  async processDue(): Promise<void> {
    const now = this.clock.now().getTime();

    if (
      !this.enabled ||
      (this.#sweptAt !== null && now - this.#sweptAt < SWEEP_MS)
    ) {
      return;
    }

    this.#sweptAt = now;

    for (const set of await this.sets.atLiveStations()) {
      await this.considered(set);
    }
  }

  async replayEnded(event: ReplayEnded): Promise<void> {
    if (!this.enabled || event.state === 'deleted') {
      return;
    }

    // A replay whose verdicts on own work are still owed is looked at once they are in.
    if (await this.owesOwnWork(event.replayId)) {
      return;
    }

    const replay = await this.replays.find(event.replayId);
    const set = replay && (await this.sets.find(replay.setId));

    if (set) {
      await this.considered(set);
    }
  }

  // The last verdict on own work an ended replay asked for looks at its station's judge, as its end would have.
  async ownWorkJudged(replayId: ReplayId): Promise<void> {
    if (!this.enabled) {
      return;
    }

    const replay = await this.replays.find(replayId);
    const set =
      replay?.endedAt && !(await this.owesOwnWork(replayId))
        ? await this.sets.find(replay.setId)
        : null;

    if (set) {
      await this.considered(set);
    }
  }

  // Whether Spotlight proposes judge claims at all, so a wait it recorded is looked at again.
  get isOn(): boolean {
    return this.enabled;
  }

  // A station whose judging waited on the line's monthly search ceiling is looked at again, as a replay ending there would; with proposals off, its wait is dropped.
  async lookedAgain(set: ReplaySet): Promise<void> {
    await (this.enabled
      ? this.considered(set)
      : this.waits.clearAtStation(set.station.stationId));
  }

  private async owesOwnWork(replayId: ReplayId): Promise<boolean> {
    return owesOwnWork(await this.ownWork.ofReplays([replayId]));
  }

  // The own work a reading's replay judged, each at a position after the replay's entries.
  private async ownWorkOf(replay: Replay) {
    const judgments = await this.ownWork.ofReplays([replay.id]);

    return {
      judgments,
      ...ownWorkReadOf(judgments, replay.entries),
    };
  }

  async ofTeamDeleted(teamId: TeamId): Promise<void> {
    await this.waits.clearOfTeam(teamId);
    for (const proposal of await this.proposals.ofTeam(teamId)) {
      await this.transaction.inTransaction(() =>
        this.proposals.save(proposal.delete()),
      );
    }
  }

  private async considered(set: ReplaySet): Promise<void> {
    try {
      const { stationId } = set.station;
      const proving = await this.proposals.provingAt(stationId);
      const waits: JudgeBudgetWait[] = [];

      if (proving) {
        await this.settled(proving);
      } else {
        await this.released(set);
        await this.consider(set, waits);
      }

      // What waits on the month now replaces what waited before; nothing waiting clears it.
      const wait = JudgeBudgetWait.furthest(waits);

      await (wait
        ? this.waits.record(wait)
        : this.waits.clearAtStation(stationId));
    } catch (error) {
      this.logger.warn(
        { err: error, stationId: set.station.stationId.value },
        'Spotlight could not look at the judge of a station; it tries again later',
      );
    }
  }

  // A held proposal is released once the station's reading reads work people sent back; the station is looked at afresh on that reading.
  private async released(set: ReplaySet): Promise<void> {
    const held = await this.proposals.allHeldAt(set.station.stationId);
    const status =
      held.length > 0
        ? settledReadingOf(await this.calibrations.statusOf(set))
        : null;

    if (!status) {
      return;
    }

    const now = this.clock.now();
    let ended: JudgeProposal | null = null;

    for (const each of held) {
      const released = each.releasedBy(status.calibration, now);

      if (released !== each) {
        ended = await this.saved(released);
      }
    }

    if (ended) {
      await this.holdEnded(ended, now);
    }
  }

  // A person sends the newest held proposal anyway: its config pull request opens in their name, and every older hold ends with it.
  async sentByAPerson(
    stationId: StationId,
    by: ChangeActor,
  ): Promise<JudgeProposal> {
    const waiting = await this.proposals.allHeldAt(stationId);
    const held = firstOf(waiting);

    if (!held) {
      throw new NoHeldJudgeProposalError(stationId);
    }
    if (await this.pullRequests.openAtStation(stationId)) {
      throw new PullRequestOpenAtStationError(stationId);
    }
    // Its pull request could only fail, and the hold would be gone with it.
    if (!(await this.isForLive(held))) {
      throw new HeldJudgeProposalOutdatedError(held.stationKey);
    }

    const now = this.clock.now();
    const sent = await this.opened(
      held,
      (id) => held.sentByAPerson(id, now),
      by,
      now,
      waiting.slice(1),
    );

    if (sent !== held) {
      await this.holdEnded(sent, now);
    }

    return sent;
  }

  // What a person can take instead of a judge search while the station's reading is off live (R11-P2-93, R11-P2-97); null while there is none.
  async stationDraft(set: ReplaySet): Promise<StationDraft | null> {
    const basis = await this.draftBasisOf(set);

    if (!basis) {
      return null;
    }
    if (!draftsChange(basis.draft)) {
      return {
        draft: basis.draft,
        taken: null,
        pullRequest: null,
        proposable: false,
      };
    }

    const take = await this.draftTake(set.station.stationId, basis.evidence);

    return {
      draft: basis.draft,
      taken: take.taken,
      pullRequest: take.pullRequest,
      proposable:
        take.retakable &&
        !(await this.pullRequests.openAtStation(set.station.stationId)),
    };
  }

  // The newest claim for what people send work back for that Spotlight tried on the station's current reading off live and declined (R11-P3-17); null while there is none.
  async declinedClaim(set: ReplaySet): Promise<DeclinedJudgeClaim | null> {
    if (!this.enabled) {
      return null;
    }

    const { station } = set;
    const status = await this.calibrations.statusOf(set);

    if (status?.kind !== 'off-live' || status.measuring) {
      return null;
    }

    const { calibration } = status;
    const live = await this.configs.live(station.lineId, station.stationId);

    if (
      !live ||
      !live.fingerprint.equals(calibration.fingerprint) ||
      live.scoring.rubricVersion !== calibration.rubricVersion
    ) {
      return null;
    }

    const declined = await this.proposals.noBetterOn(
      station.stationId,
      calibration.replayId,
    );

    for (const each of declined) {
      const tried = each.declinedClaimOn(
        calibration,
        this.calibrations.standard,
      );

      if (tried) {
        return tried;
      }
    }

    return null;
  }

  // A person takes the draft as it is: its config pull request opens in their name, unproved on replays. A second take finds the first, unless its pull request failed to open.
  async proposeDraft(set: ReplaySet, by: ChangeActor): Promise<JudgeProposal> {
    const { stationId } = set.station;
    const basis = await this.draftBasisOf(set);

    if (!basis || !draftsChange(basis.draft)) {
      throw new NoJudgeDraftError(stationId);
    }

    const take = await this.draftTake(stationId, basis.evidence);

    if (take.taken && !take.retakable) {
      return take.taken;
    }
    if (await this.pullRequests.openAtStation(stationId)) {
      throw new PullRequestOpenAtStationError(stationId);
    }

    const { view } = basis;
    const now = this.clock.now();
    const id = ConfigPullRequestId.of(this.ids.generate());
    const proposal = JudgeProposal.draft({
      id: JudgeProposalId.of(this.ids.generate()),
      station: set.station,
      stationKey: view.key,
      setId: set.id,
      replayId: basis.replay.id,
      seedCandidateId: basis.replay.candidateId,
      fingerprint: basis.fingerprint,
      rubricVersion: basis.rubricVersion,
      evidence: take.evidence,
      ...basis.judge,
      ...draftChanges(basis.draft),
      before: basis.figures,
      pullRequestId: id,
      // A draft costs no judge session; the replay it rests on names the currency.
      currency: basis.replay.ceiling.currency,
      at: now,
    });

    try {
      await this.transaction.inTransaction(async () => {
        await this.proposals.add(proposal);
        await this.pullRequests.add(
          ConfigPullRequest.proposeJudge({
            id,
            proposalId: proposal.id,
            station: proposal.station,
            stationKey: view.key,
            lineKey: view.lineKey,
            source: view.source,
            at: now,
            by,
          }),
        );
      });
    } catch (error) {
      // Another take at the same time came first: this one finds it.
      if (error instanceof JudgeProposalExistsError) {
        const first = (await this.draftTake(stationId, basis.evidence)).taken;

        if (first) {
          return first;
        }
      }
      throw error;
    }

    return proposal;
  }

  private async draftTake(
    stationId: StationId,
    evidence: string,
  ): Promise<DraftTake> {
    const takes = await this.proposals.drafts(stationId, evidence);
    const taken = itemAt(takes, takes.length - 1) ?? null;
    const pullRequest = taken?.pullRequestId
      ? await this.pullRequests.find(taken.pullRequestId)
      : null;

    return {
      taken,
      pullRequest,
      evidence: takes.length > 0 ? `${evidence}#${takes.length}` : evidence,
      retakable:
        taken === null ||
        pullRequest === null ||
        pullRequest.current === 'failed',
    };
  }

  // The draft from the station's reading off live, on its live judge.
  private async draftBasisOf(set: ReplaySet): Promise<DraftBasis | null> {
    if (!this.enabled) {
      return null;
    }

    const { station } = set;
    const status = await this.calibrations.statusOf(set);

    if (status?.kind !== 'off-live' || status.measuring) {
      return null;
    }

    const { calibration, shortfalls } = status;
    const [live, view, replay] = await Promise.all([
      this.configs.live(station.lineId, station.stationId),
      this.lines.station(station.lineId, station.stationId),
      this.replays.find(calibration.replayId),
    ]);
    if (
      !live ||
      !view ||
      !live.fingerprint.equals(calibration.fingerprint) ||
      live.scoring.rubricVersion !== calibration.rubricVersion ||
      !replay?.answered(set)
    ) {
      return null;
    }

    const { claims, passThreshold, mustHold } = live.scoring.judge;
    const [themes, originals, own] = await Promise.all([
      this.themes.at(station.lineId, station.stationId),
      this.uncorrected.among(replay.outcome().originals),
      this.ownWorkOf(replay),
    ]);
    const draft = judgeDraftOf({
      shortfalls,
      claims,
      mustHold,
      acceptedRuns: calibration.figures.runs,
      themes,
      passed: own.runs
        .filter(
          (each) =>
            each.succeeded === true &&
            originals.sentBack.has(each.original.value),
        )
        .map((each) => ({ run: each.original, taskId: each.taskId.value })),
      missed: calibration.figures.missedClaims,
      failingOf: (claim) =>
        this.failingAcceptedOf(replay, set, originals, claim),
    });

    return {
      draft,
      // What the draft rests on, apart from what a proof rests on, so a person takes each draft once.
      evidence: this.hash.sha256(
        JSON.stringify({
          drafted: replay.id.value,
          fingerprint: calibration.fingerprint.value,
          rubric: calibration.rubricVersion,
          added: draft.sentBack?.claim ?? null,
          loosened: draft.accepted
            ? [draft.accepted.claim, draft.accepted.rewrite]
            : null,
        }),
      ),
      replay,
      figures: calibration.figures,
      fingerprint: calibration.fingerprint,
      rubricVersion: calibration.rubricVersion,
      judge: { claims, passThreshold, mustHold },
      view,
    };
  }

  private async consider(
    set: ReplaySet,
    waits: JudgeBudgetWait[],
  ): Promise<JudgeProposal | null> {
    const { station } = set;
    // A reading off live, or within sampling error of it, asks for claims; one whose judge disagrees with itself, for rewrites.
    const status = settledReadingOf(await this.calibrations.statusOf(set));

    if (!status) {
      return null;
    }

    const { calibration } = status;
    const [live, view] = await Promise.all([
      this.configs.live(station.lineId, station.stationId),
      this.lines.station(station.lineId, station.stationId),
    ]);
    const policy = live?.search;

    if (
      !live ||
      !view ||
      !policy?.enabled ||
      !live.fingerprint.equals(calibration.fingerprint) ||
      live.scoring.rubricVersion !== calibration.rubricVersion
    ) {
      return null;
    }

    // The judge reading the search gate refuses on.
    const judge = await this.healths.judgeOf(set);

    // Read on a replay older than the station's reading, the judge is read again on the newer one first: its runs are judged twice, and rewrites are proved there.
    const newer = judge?.unstable === true ? judge.newer : null;
    const older = newer !== null;

    if (newer) {
      // A search's seed calibration judges its runs twice anyway.
      if (!(await this.searches.activeAtStation(station.stationId))) {
        await this.judgedTwice(newer.replayId, set, policy, waits);
      }
      // Claims for the reading's shortfalls go ahead meanwhile; rewrites wait.
      if (status.shortfalls.length === 0) {
        return null;
      }
    }

    // Rewrites are read once every run is judged twice, by the live config's judge.
    const unstable =
      !older &&
      judge?.unstable === true &&
      !judge.earlierConfig &&
      judge.pending === 0;

    if (status.shortfalls.length === 0 && !unstable) {
      return null;
    }

    // Rewrites alone are proved on the runs that judge judged twice.
    const replay = await this.replays.find(
      status.shortfalls.length === 0 && judge
        ? judge.replayId
        : calibration.replayId,
    );

    // A reading judged on the question the set's replays were asked before waits for one on the question asked now, and one owed verdicts on own work waits for them.
    if (!replay?.answered(set) || (await this.owesOwnWork(replay.id))) {
      return null;
    }

    const { claims, passThreshold, mustHold } = live.scoring.judge;
    const themes = await this.themes.at(station.lineId, station.stationId);
    const outcome = replay.outcome();
    const originals = await this.uncorrected.among(outcome.originals);
    const plan = this.planOf(
      status.shortfalls,
      calibration.figures.missedClaims,
      claims,
      mustHold,
      themes,
      replay,
      set,
      originals,
      unstable,
    );

    // A search at the station, its pick, or a change open there, goes first.
    if (
      plan.added.length +
        plan.removed.length +
        plan.kept.length +
        plan.hardened.length +
        plan.tightened.length ===
        0 ||
      (await this.searches.activeAtStation(station.stationId)) ||
      (await resultPendingAt(
        station.stationId,
        this.searches,
        this.pullRequests,
      )) ||
      (await this.pullRequests.openAtStation(station.stationId)) ||
      (await this.proposals.provingAt(station.stationId))
    ) {
      return null;
    }

    // What the proposal rests on, not how many corrections it counted, so one more correction asks nothing again.
    const evidence = this.hash.sha256(
      JSON.stringify({
        replay: replay.id.value,
        fingerprint: calibration.fingerprint.value,
        rubric: calibration.rubricVersion,
        // A claim proposed as must-hold reads differently, so it is new evidence.
        added: plan.added.map((each) => [
          each.claim,
          each.themes.map((theme) => theme.key),
          ...(each.mustHold ? ['must-hold'] : []),
        ]),
        removed: plan.removed.map((each) => each.claim),
        kept: plan.kept.map((each) => [each.claim, each.theme.key]),
        ...(plan.hardened.length > 0
          ? {
              hardened: plan.hardened.map((each) => [
                each.claim,
                each.themes.map((theme) => theme.key),
              ]),
            }
          : {}),
        ...(plan.tightened.length > 0
          ? {
              tightened: plan.tightened.map((each) => [
                each.claim,
                each.rewrite,
              ]),
            }
          : {}),
      }),
    );
    const now = this.clock.now();

    if (
      (await this.proposals.madeFrom(station.stationId, evidence)) ||
      (await this.proposals.startedAtSince(
        station.stationId,
        new Date(now.getTime() - DAY_MS),
      )) >= policy.requestsPerDay
    ) {
      return null;
    }

    const toMark =
      plan.added.length + plan.tightened.length > 0
        ? await this.markedRunsOf(
            replay,
            set,
            originals,
            plan.tightened.length > 0,
          )
        : [];
    const sessions =
      toMark.length +
      (plan.tightened.length > 0
        ? toMark.filter((each) => each.judgedTwice).length
        : 0);
    const estimate = marksEstimateOf(sessions, policy.currency);
    const started = JudgeProposal.start({
      id: JudgeProposalId.of(this.ids.generate()),
      station,
      stationKey: view.key,
      setId: set.id,
      replayId: replay.id,
      seedCandidateId: replay.candidateId,
      fingerprint: calibration.fingerprint,
      rubricVersion: calibration.rubricVersion,
      evidence,
      claims,
      passThreshold,
      mustHold,
      ...plan,
      toMark: toMark.map(({ run, position, judgedTwice }) => ({
        run,
        position,
        judgedTwice,
      })),
      estimate,
      before: calibration.figures,
      createdAt: now,
    });

    const ceilings = await this.months.ceilingsOf(station.lineId, policy, now);
    const refused = await this.transaction.inTransaction(async () => {
      const month = await this.months.locked(station, ceilings, now);

      if (!fitsMonth(ceilings, month.tally, 'search', estimate)) {
        return month;
      }

      await this.proposals.add(started);

      for (const { run, reference, referenceStacks } of toMark) {
        for (const mark of started.marksOf(run)) {
          const attempt = PROPOSAL_ATTEMPTS[mark];

          const earlier = await this.judgings.of(run, attempt);

          if (earlier) {
            await this.judgings.save(earlier.delete());
          }

          await this.judgings.add(
            ChangeJudging.proposalMarking({
              runId: run,
              attempt,
              workspaceId: station.workspaceId,
              teamId: station.teamId,
              claims: started.markedClaims,
              reference,
              referenceStacks,
              now,
            }),
          );
        }
      }

      return null;
    });

    if (refused) {
      this.logger.info(
        { stationId: station.stationId.value },
        "A judge proposal waits: proving it would pass the line's monthly search ceiling",
      );
      waits.push(waitOn('proposal', set, estimate, refused, now));
      return null;
    }

    return toMark.length === 0 ? this.concluded(started) : started;
  }

  private async judgedTwice(
    replayId: ReplayId,
    set: ReplaySet,
    policy: SearchPolicy,
    waits: JudgeBudgetWait[],
  ): Promise<void> {
    const toRejudge = (replay: Replay | null): number =>
      !replay || replay.isInProgress ? 0 : replay.toRejudge;

    if (toRejudge(await this.replays.find(replayId)) === 0) {
      return;
    }

    const now = this.clock.now();
    const { station } = set;
    const ceilings = await this.months.ceilingsOf(station.lineId, policy, now);
    let month = null as SearchMonth | null;
    let refused = null as JudgeBudgetWait | null;

    // Read once the month is locked, so that a second judging asked for meanwhile is seen.
    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      async () => {
        month = await this.months.locked(station, ceilings, now);

        return this.replays.find(replayId);
      },
      async (replay) => {
        const runs = toRejudge(replay);

        refused = null;

        if (!month || runs === 0) {
          return replay;
        }

        const estimate = marksEstimateOf(runs, policy.currency);

        if (fitsMonth(ceilings, month.tally, 'search', estimate)) {
          return this.rejudgingAsked(replay);
        }

        refused = waitOn('judged-twice', set, estimate, month, now);

        return replay;
      },
    );

    if (refused) {
      this.logger.info(
        { stationId: station.stationId.value },
        "Judging the station's newest reading twice waits: it would pass the line's monthly search ceiling",
      );
      waits.push(refused);
    }
  }

  // Asked for with the replay's change, so the month holds each second judging from then on; the event that asks for it finds it asked.
  private async rejudgingAsked(replay: Replay): Promise<Replay> {
    const requested = replay.rejudgingRequested();

    for (const { run, wantsRejudging } of replay.entries) {
      if (run && wantsRejudging) {
        await this.requests.requeue(run, replay.judgedBy);
      }
    }

    return requested;
  }

  // A proposal still proving concludes once its marks are in, or as unjudged once it waited too long for them.
  private async settled(proving: JudgeProposal): Promise<void> {
    if (proving.allMarked) {
      await this.concluded(proving);
    } else if (
      this.clock.now().getTime() - proving.createdAt.getTime() >=
      MARKS_AWAITED_FOR_MS
    ) {
      await this.saved(proving.declinedAs('unjudged', null, this.clock.now()));
    }
  }

  async marked(
    run: RunId,
    verdict: JudgeVerdict | null,
    mark: ProposalMarkIndex = 0,
  ): Promise<void> {
    const proposal = await this.proposals.marking(run);

    if (!proposal?.isProving) {
      return;
    }

    const marks: AddedMarks | null = verdict && {
      results: verdict.claimResults,
      inapplicable: verdict.inapplicable,
    };

    try {
      const next = proposal.marked(run, marks, mark);

      if (next === proposal) {
        return;
      }

      await this.transaction.inTransaction(() => this.proposals.save(next));
    } catch (error) {
      if (error instanceof JudgeProposalVersionConflictError) {
        return this.marked(run, verdict, mark);
      }
      throw error;
    }

    const saved = await this.proposals.find(proposal.id);

    if (saved?.isProving && saved.allMarked) {
      await this.concluded(saved);
    }
  }

  private planOf(
    shortfalls: readonly string[],
    missed: readonly { readonly claim: string; readonly failed: number }[],
    claims: readonly string[],
    mustHold: readonly string[],
    themes: readonly CorrectionTheme[],
    replay: Replay,
    set: ReplaySet,
    originals: CalibrationOriginals,
    unstable: boolean,
  ): Plan {
    const sentBack = shortfalls.includes('sent-back');
    const removed: RemovedClaim[] = [];
    const kept: KeptClaim[] = [];
    const missedHere = shortfalls.includes('success')
      ? missed.filter((each) => claims.includes(each.claim))
      : [];

    for (const miss of missedHere) {
      const enforced = enforcementOf(
        miss.claim,
        themes,
        this.failingAcceptedRunsOf(replay, set, originals, miss.claim),
      );

      if (enforced.keep) {
        kept.push({
          claim: miss.claim,
          failed: miss.failed,
          theme: themeRefOf(enforced.theme),
          since: enforced.since,
          olderRuns: enforced.olderRuns,
          runs: enforced.runs,
        });
      } else {
        removed.push({ claim: miss.claim, failed: miss.failed });
      }
    }

    // A send-back reason is a deal-breaker: its claim must hold whatever the threshold.
    const added = sentBack
      ? missingClaimsOf(themes, claims).map((each) => ({
          claim: each.claim,
          themes: each.themes.map(themeRefOf),
          mustHold: true,
        }))
      : [];
    // A claim accepted work fails on keeps its kind: removing or keeping it decides.
    const hardened = sentBack
      ? claimsToHoldOf(themes, claims, mustHold)
          .filter(
            (each) => !missedHere.some((miss) => miss.claim === each.claim),
          )
          .map((each) => ({
            claim: each.claim,
            themes: each.themes.map(themeRefOf),
          }))
      : [];
    // A judge that gives a different verdict twice for the same run gets its least stable claims loosened.
    const touched = [...removed, ...kept, ...hardened].map(
      (each) => each.claim,
    );
    const tightened = unstable
      ? claimsToTightenOf(
          claimFlipsOf(replay.entries),
          claims,
          // A marking session asks at most as many claims as a judge has.
          MAX_CLAIMS - added.length,
        ).filter((each) => !touched.includes(each.claim))
      : [];

    return { added, removed, kept, hardened, tightened };
  }

  // When the accepted first runs ended whose replays failed on the claim.
  private failingAcceptedRunsOf(
    replay: Replay,
    set: ReplaySet,
    originals: CalibrationOriginals,
    claim: string,
  ): readonly Date[] {
    return this.failingAcceptedOf(replay, set, originals, claim).map(
      (each) => each.endedAt,
    );
  }

  // The accepted first runs whose replays failed on the claim, each with what the judge said about it on every such replay.
  private failingAcceptedOf(
    replay: Replay,
    set: ReplaySet,
    originals: CalibrationOriginals,
    claim: string,
  ): readonly FailedAcceptedRun[] {
    const reasons = new Map<string, string[]>();

    for (const each of replay.entries) {
      const verdict = each.verdict;
      const at = verdict?.claims.indexOf(claim) ?? -1;

      if (
        originals.uncorrected.has(each.original.value) &&
        verdict !== null &&
        at >= 0 &&
        !verdict.claimResults[at] &&
        !verdict.inapplicable.includes(at)
      ) {
        reasons.set(each.original.value, [
          ...(reasons.get(each.original.value) ?? []),
          ...verdict.reasons
            .filter((reason) => reason.claim === at)
            .map((reason) => reason.text),
        ]);
      }
    }

    return set.entries.flatMap((each) => {
      const said = reasons.get(each.runId.value);

      return said
        ? [{ run: each.runId, endedAt: each.endedAt, reasons: said }]
        : [];
    });
  }

  // The judged replays of accepted first runs, the judged own work of those people sent back, and with rewrites the replays judged twice, each to be marked against the reference its verdict had, else the set's.
  private async markedRunsOf(
    replay: Replay,
    set: ReplaySet,
    originals: CalibrationOriginals,
    judgedTwice: boolean,
  ): Promise<readonly ToMark[]> {
    const marked: ToMark[] = [];
    const twice = new Set(
      judgedTwice
        ? judgedTwiceOf(replay.entries).map((each) => each.position)
        : [],
    );

    for (const each of replay.entries) {
      const read =
        twice.has(each.position) ||
        originals.uncorrected.has(each.original.value);

      if (!read || !each.run || !each.verdict) {
        continue;
      }

      const judged = await this.judgings.of(each.run, 1);
      const reference = judged
        ? { run: judged.reference, stacks: judged.referenceStacks }
        : set.referenceOf(each.original);

      if (reference) {
        marked.push({
          run: each.run,
          position: each.position,
          judgedTwice: twice.has(each.position),
          reference: reference.run,
          referenceStacks: reference.stacks,
        });
      }
    }

    const own = await this.ownWorkOf(replay);

    for (const each of own.runs) {
      const reference = own.judgments.find((judgment) =>
        judgment.original.equals(each.original),
      )?.reference;

      if (reference && originals.sentBack.has(each.original.value)) {
        marked.push({
          run: each.original,
          position: each.position,
          judgedTwice: false,
          reference: reference.run,
          referenceStacks: reference.stacks,
        });
      }
    }

    return marked;
  }

  private async isForLive(proposal: JudgeProposal): Promise<boolean> {
    const { lineId, stationId } = proposal.station;

    return proposal.isFor(await this.configs.live(lineId, stationId));
  }

  // Two last marks can both conclude; the one that saves second finds it concluded.
  private async concluded(proposal: JudgeProposal): Promise<JudgeProposal> {
    try {
      return await this.conclusionOf(proposal);
    } catch (error) {
      if (error instanceof JudgeProposalVersionConflictError) {
        return proposal;
      }
      throw error;
    }
  }

  private async conclusionOf(proposal: JudgeProposal): Promise<JudgeProposal> {
    const replay = await this.replays.find(proposal.replayId);
    const now = this.clock.now();

    // What its marks say is about a judge the station no longer has: nothing is held, opened or told.
    if (!replay || !(await this.isForLive(proposal))) {
      const declined = await this.saved(
        proposal.declinedAs('unjudged', null, now),
      );

      this.logger.info(
        {
          stationId: proposal.station.stationId.value,
          proposalId: proposal.id.value,
        },
        'Declined a judge proposal, as what it was proved against is no longer live',
      );
      return declined;
    }
    if (!proposal.changesClaims) {
      const declined = await this.saved(proposal.declinedAs('kept', null, now));

      await this.noticed(declined, false);
      return declined;
    }
    if (proposal.markedTooFew) {
      return this.saved(proposal.declinedAs('unjudged', null, now));
    }

    const outcome = replay.outcome();
    const verdicts = new Map(
      replay.entries.map((each) => [each.position, each.verdict]),
    );
    const own = await this.ownWorkOf(replay);
    const verdictAt = (position: number) =>
      verdicts.get(position) ?? own.verdictAt(position);
    const originals = await this.uncorrected.among(outcome.originals);
    const twice = judgedTwiceOf(replay.entries);
    // Each change is read alone, and only those that help without making a side worse are proposed.
    const selection = claimSelectionOf(
      proposal.changes,
      (changes) => {
        const change = proposal.changeWith(changes);

        return {
          ...rejudgedReadingOf(
            outcome,
            originals,
            own.runs,
            verdictAt,
            change,
            (position) => proposal.marksWith(changes, position),
          ),
          agreement:
            proposal.tightened.length > 0
              ? selfAgreementWith(twice, change, (position, mark) =>
                  proposal.marksWith(changes, position, mark),
                )
              : null,
        };
      },
      this.calibrations.standard,
    );
    const { reading, effects } = selection;

    if (selection.taken.length === 0) {
      const declined = await this.saved(
        proposal.declinedAs('no-better', reading, now, effects),
      );

      if (declined.kept.length > 0) {
        await this.noticed(declined, false);
      }
      return declined;
    }

    // A change that loosens the judge, read on no work people sent back, waits for that side (R11-P3-20).
    if (proposal.holdsWith(reading, effects)) {
      const held = await this.heldInPlaceOfEarlier(
        proposal.heldOn(reading, effects, this.calibrations.standard, now),
        now,
      );

      await this.heldNoticed(held, now);
      return held;
    }

    const proposed = await this.withPullRequest(
      proposal,
      reading,
      effects,
      now,
    );

    if (proposed.stage === 'proposed') {
      await this.noticed(proposed, true);
    }

    return proposed;
  }

  private async withPullRequest(
    proposal: JudgeProposal,
    reading: Reading,
    effects: readonly ClaimEffect[],
    now: Date,
  ): Promise<JudgeProposal> {
    try {
      return await this.opened(
        proposal,
        (id) =>
          proposal.proposed(
            reading,
            effects,
            this.calibrations.standard,
            id,
            now,
          ),
        ChangeActor.spotlight(proposal.station.workspaceId),
        now,
      );
    } catch (error) {
      // Another change opened at the station first: the proposal concludes on a later look.
      if (error instanceof PullRequestOpenAtStationError) {
        return proposal;
      }
      throw error;
    }
  }

  // The proposal concludes with its config pull request and the end of the older holds it replaces, in one transaction.
  private async opened(
    proposal: JudgeProposal,
    concluded: (id: ConfigPullRequestId) => JudgeProposal,
    by: ChangeActor,
    now: Date,
    older: readonly JudgeProposal[] = [],
  ): Promise<JudgeProposal> {
    const view = await this.lines.station(
      proposal.station.lineId,
      proposal.station.stationId,
    );

    if (!view) {
      return proposal;
    }

    const id = ConfigPullRequestId.of(this.ids.generate());

    return this.transaction.inTransaction(async () => {
      const proposed = concluded(id);

      await this.proposals.save(proposed);
      for (const each of older) {
        await this.superseded(each, proposed, now);
      }
      await this.pullRequests.add(
        ConfigPullRequest.proposeJudge({
          id,
          proposalId: proposal.id,
          station: proposal.station,
          stationKey: view.key,
          lineKey: view.lineKey,
          source: view.source,
          at: now,
          by,
        }),
      );

      return proposed;
    });
  }

  // The newer hold ends every earlier one in the same transaction, so only one waits at the station.
  // A station proves one proposal at a time, so the next hold there starts after this one is stored, and reads it.
  private async heldInPlaceOfEarlier(
    held: JudgeProposal,
    now: Date,
  ): Promise<JudgeProposal> {
    return this.transaction.inTransaction(async () => {
      await this.proposals.save(held);

      for (const each of await this.proposals.allHeldAt(
        held.station.stationId,
      )) {
        await this.superseded(each, held, now);
      }

      return held;
    });
  }

  // One a person sent or a reading released meanwhile stays so: it is not held any more.
  private async superseded(
    earlier: JudgeProposal,
    newer: JudgeProposal,
    now: Date,
  ): Promise<void> {
    const superseded = earlier.supersededBy(newer, now);

    if (superseded === earlier) {
      return;
    }
    try {
      await this.proposals.save(superseded);
    } catch (error) {
      if (!(error instanceof JudgeProposalVersionConflictError)) {
        throw error;
      }
    }
  }

  private async heldNoticed(held: JudgeProposal, now: Date): Promise<void> {
    await this.notices
      .adviseUntilEnded(
        {
          workspaceId: held.station.workspaceId,
          teamId: held.station.teamId,
          lineId: held.station.lineId,
          stationId: held.station.stationId,
          about: HELD_ABOUT,
          headline: `Spotlight holds a looser judge for the ${held.stationKey} station`,
          points: [HELD_FOR_SENT_BACK, ...held.takenRemoved.map(removalPoint)],
        },
        now,
      )
      .catch((error: unknown) =>
        this.logger.warn(
          { err: error, proposalId: held.id.value },
          'The team could not be told about a held judge proposal',
        ),
      );
  }

  // The team is told that nothing is held only once that is so: a newer hold may have come meanwhile.
  private async holdEnded(proposal: JudgeProposal, now: Date): Promise<void> {
    const { teamId, stationId } = proposal.station;

    try {
      if (!(await this.proposals.heldAt(stationId))) {
        await this.notices.endAdvice(
          { teamId, stationId, about: HELD_ABOUT },
          now,
        );
      }
    } catch (error) {
      this.logger.warn(
        { err: error, proposalId: proposal.id.value },
        'Spotlight could not end the advice that a judge proposal is held',
      );
    }
  }

  private async saved(proposal: JudgeProposal): Promise<JudgeProposal> {
    await this.transaction.inTransaction(() => this.proposals.save(proposal));
    return proposal;
  }

  private async noticed(
    proposal: JudgeProposal,
    proposed: boolean,
  ): Promise<void> {
    const changes = proposed ? [...proposal.takenAdded] : [];
    const removals = proposed ? [...proposal.takenRemoved] : [];
    const hardenings = proposed ? [...proposal.takenHardened] : [];
    const rewrites = proposed ? [...proposal.takenTightened] : [];
    const points = [
      ...changes.map(
        (each) =>
          `Add “${each.claim}”${each.mustHold ? ' as a must-hold claim' : ''}: people sent work back for it (${each.themes.map((theme) => theme.key).join(', ')}).`,
      ),
      ...hardenings.map(
        (each) =>
          `Make “${each.claim}” must-hold: people sent work back for it (${each.themes.map((theme) => theme.key).join(', ')}).`,
      ),
      ...removals.map(removalPoint),
      ...rewrites.map(
        (each) =>
          `Reword “${each.claim}” as “${each.rewrite}”: the judge marked it differently on ${each.flipped} runs it judged twice.`,
      ),
      ...proposal.kept.map(keptLine),
    ];

    await this.notices
      .advise({
        workspaceId: proposal.station.workspaceId,
        teamId: proposal.station.teamId,
        lineId: proposal.station.lineId,
        stationId: proposal.station.stationId,
        // The team hears once of what a notice is about: of each proposal, and of the same kept claims only once.
        about: proposed
          ? `judge-claims ${proposal.id.value}`
          : `judge-claims kept ${this.hash.sha256(
              JSON.stringify(proposal.kept.map((each) => each.claim).sort()),
            )}`,
        headline: proposed
          ? `Spotlight proposes judge claims for the ${proposal.stationKey} station, in a config pull request for a person to decide`
          : `The ${proposal.stationKey} station's judge keeps claims the team now enforces`,
        points,
      })
      .catch((error: unknown) =>
        this.logger.warn(
          { err: error, proposalId: proposal.id.value },
          'The team could not be told about a judge proposal',
        ),
      );
  }
}
