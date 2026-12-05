import type { HashPort } from '@replays/application/ports/hash.port';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { SearchNoticesPort } from '@replays/application/ports/search-notices.port';
import type { StationThemesPort } from '@replays/application/ports/station-themes.port';
import { keptLine } from '@replays/application/rendering/judge-proposal-body';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import { resultPendingAt } from '@replays/application/services/result-pending';
import type { SearchMonths } from '@replays/application/services/search-months.service';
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
  type ThemeRef,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { JudgeProposalVersionConflictError } from '@replays/domain/exceptions/judge-proposal-version-conflict.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { JudgeProposalRepository } from '@replays/domain/repositories/judge-proposal.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type ClaimEffect,
  claimSelectionOf,
} from '@replays/domain/services/claim-change-selection';
import {
  type CorrectionTheme,
  claimsToHoldOf,
  enforcementOf,
  missingClaimsOf,
} from '@replays/domain/services/judge-claim-themes';
import {
  type AddedMarks,
  rejudgedReadingOf,
} from '@replays/domain/services/rejudged-calibration';
import type { CalibrationOriginals } from '@replays/domain/services/replay-calibration';
import { fitsMonth } from '@replays/domain/services/search-month';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { PROPOSAL_ATTEMPT } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

// What one judge session marking a run is expected to cost: about the 90th percentile of change judgings.
const MARK_ESTIMATE = 0.15;

const SWEEP_MS = 60 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

// A proposal whose marks have not all come back by then is read as unjudged.
const PROVING_FOR_MS = 2 * DAY_MS;

const themeRefOf = (theme: CorrectionTheme): ThemeRef => ({
  key: theme.key,
  summary: theme.summary,
  corrections: theme.corrections.length,
  tasks: new Set(theme.corrections.map((each) => each.taskId)).size,
});

interface ToMark {
  readonly run: RunId;
  readonly position: number;
  readonly reference: RunId;
  readonly referenceStacks: readonly string[];
}

interface Plan {
  readonly added: readonly AddedClaim[];
  readonly removed: readonly RemovedClaim[];
  readonly kept: readonly KeptClaim[];
  readonly hardened: readonly HardenedClaim[];
}

// Proposes judge claims from what people correct, proves them on the station's calibration replays, and opens a config pull request when they move the reading toward live.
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
    private readonly months: Pick<SearchMonths, 'of'>,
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
    private readonly enabled: boolean,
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

    const replay = await this.replays.find(event.replayId);
    const set = replay && (await this.sets.find(replay.setId));

    if (set) {
      await this.considered(set);
    }
  }

  async ofTeamDeleted(teamId: TeamId): Promise<void> {
    for (const proposal of await this.proposals.ofTeam(teamId)) {
      await this.transaction.inTransaction(() =>
        this.proposals.save(proposal.delete()),
      );
    }
  }

  private async considered(set: ReplaySet): Promise<void> {
    try {
      const proving = await this.proposals.provingAt(set.station.stationId);

      if (proving) {
        await this.settled(proving);
      } else {
        await this.consider(set);
      }
    } catch (error) {
      this.logger.warn(
        { err: error, stationId: set.station.stationId.value },
        'Spotlight could not look at the judge of a station; it tries again later',
      );
    }
  }

  async consider(set: ReplaySet): Promise<JudgeProposal | null> {
    const { station } = set;
    const status = await this.calibrations.statusOf(set);

    if (status?.kind !== 'off-live' || status.measuring) {
      return null;
    }

    const { calibration } = status;
    const [live, replay, view] = await Promise.all([
      this.configs.live(station.lineId, station.stationId),
      this.replays.find(calibration.replayId),
      this.lines.station(station.lineId, station.stationId),
    ]);
    const policy = live?.search;

    if (
      !live ||
      !replay ||
      !view ||
      !policy?.enabled ||
      !live.fingerprint.equals(calibration.fingerprint) ||
      live.scoring.rubricVersion !== calibration.rubricVersion
    ) {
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
    );

    // A search at the station, its pick, or a change open there, goes first.
    if (
      plan.added.length +
        plan.removed.length +
        plan.kept.length +
        plan.hardened.length ===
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
      plan.added.length > 0
        ? await this.markedRunsOf(replay, set, originals)
        : [];
    const estimate = Money.of(toMark.length * MARK_ESTIMATE, policy.currency);
    const month = await this.months.of(station.lineId, policy, now);

    if (!fitsMonth(month.ceilings, month.tally, 'search', estimate)) {
      this.logger.info(
        { stationId: station.stationId.value },
        "A judge proposal waits: proving it would pass the line's monthly search ceiling",
      );
      return null;
    }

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
      toMark: toMark.map(({ run, position }) => ({ run, position })),
      estimate,
      before: calibration.figures,
      createdAt: now,
    });

    await this.transaction.inTransaction(async () => {
      await this.proposals.add(started);

      for (const { run, reference, referenceStacks } of toMark) {
        const earlier = await this.judgings.of(run, PROPOSAL_ATTEMPT);

        if (earlier) {
          await this.judgings.save(earlier.delete());
        }

        await this.judgings.add(
          ChangeJudging.proposalMarking({
            runId: run,
            workspaceId: station.workspaceId,
            teamId: station.teamId,
            claims: plan.added.map((each) => each.claim),
            reference,
            referenceStacks,
            now,
          }),
        );
      }
    });

    return toMark.length === 0 ? this.concluded(started) : started;
  }

  // A proposal still proving concludes once its marks are in, or as unjudged once it waited too long for them.
  private async settled(proving: JudgeProposal): Promise<void> {
    if (proving.allMarked) {
      await this.concluded(proving);
    } else if (
      this.clock.now().getTime() - proving.createdAt.getTime() >=
      PROVING_FOR_MS
    ) {
      await this.saved(proving.declinedAs('unjudged', null, this.clock.now()));
    }
  }

  async marked(run: RunId, verdict: JudgeVerdict | null): Promise<void> {
    const proposal = await this.proposals.marking(run);

    if (!proposal?.isProving) {
      return;
    }

    const marks: AddedMarks | null = verdict && {
      results: verdict.claimResults,
      inapplicable: verdict.inapplicable,
    };

    try {
      const next = proposal.marked(run, marks);

      if (next === proposal) {
        return;
      }

      await this.transaction.inTransaction(() => this.proposals.save(next));
    } catch (error) {
      if (error instanceof JudgeProposalVersionConflictError) {
        return this.marked(run, verdict);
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

    return { added, removed, kept, hardened };
  }

  // When the accepted first runs ended whose replays failed on the claim.
  private failingAcceptedRunsOf(
    replay: Replay,
    set: ReplaySet,
    originals: CalibrationOriginals,
    claim: string,
  ): readonly Date[] {
    const failing = new Set(
      replay.entries
        .filter((each) => {
          const verdict = each.verdict;
          const at = verdict?.claims.indexOf(claim) ?? -1;

          return (
            originals.uncorrected.has(each.original.value) &&
            verdict !== null &&
            at >= 0 &&
            !verdict.claimResults[at] &&
            !verdict.inapplicable.includes(at)
          );
        })
        .map((each) => each.original.value),
    );

    return set.entries
      .filter((each) => failing.has(each.runId.value))
      .map((each) => each.endedAt);
  }

  // The judged replays of first runs on either side, each to be marked on the added claims against the reference its verdict had, else the set's.
  private async markedRunsOf(
    replay: Replay,
    set: ReplaySet,
    originals: CalibrationOriginals,
  ): Promise<readonly ToMark[]> {
    const marked: ToMark[] = [];

    for (const each of replay.entries) {
      const read =
        originals.uncorrected.has(each.original.value) ||
        originals.sentBack.has(each.original.value);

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
          reference: reference.run,
          referenceStacks: reference.stacks,
        });
      }
    }

    return marked;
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

    if (!replay) {
      return this.saved(proposal.declinedAs('unjudged', null, now));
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
    const originals = await this.uncorrected.among(outcome.originals);
    // Each change is read alone, and only those that help without making a side worse are proposed.
    const selection = claimSelectionOf(
      proposal.changes,
      (changes) =>
        rejudgedReadingOf(
          outcome,
          originals,
          (position) => verdicts.get(position) ?? null,
          proposal.changeWith(changes),
          (position) => proposal.marksWith(changes, position),
        ),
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
    const view = await this.lines.station(
      proposal.station.lineId,
      proposal.station.stationId,
    );

    if (!view) {
      return proposal;
    }

    const id = ConfigPullRequestId.of(this.ids.generate());

    try {
      return await this.transaction.inTransaction(async () => {
        const proposed = proposal.proposed(
          reading,
          effects,
          this.calibrations.standard,
          id,
          now,
        );

        await this.proposals.save(proposed);
        await this.pullRequests.add(
          ConfigPullRequest.proposeJudge({
            id,
            proposalId: proposal.id,
            station: proposal.station,
            stationKey: view.key,
            lineKey: view.lineKey,
            source: view.source,
            at: now,
            by: ChangeActor.spotlight(proposal.station.workspaceId),
          }),
        );

        return proposed;
      });
    } catch (error) {
      // Another change opened at the station first: the proposal concludes on a later look.
      if (error instanceof PullRequestOpenAtStationError) {
        return proposal;
      }
      throw error;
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
    const points = [
      ...changes.map(
        (each) =>
          `Add “${each.claim}”${each.mustHold ? ' as a must-hold claim' : ''}: people sent work back for it (${each.themes.map((theme) => theme.key).join(', ')}).`,
      ),
      ...hardenings.map(
        (each) =>
          `Make “${each.claim}” must-hold: people sent work back for it (${each.themes.map((theme) => theme.key).join(', ')}).`,
      ),
      ...removals.map(
        (each) =>
          `Remove “${each.claim}”: replays of accepted work failed it ${each.failed} times, and no one corrects work for it.`,
      ),
      ...proposal.kept.map(keptLine),
    ];

    await this.notices
      .advise({
        workspaceId: proposal.station.workspaceId,
        teamId: proposal.station.teamId,
        lineId: proposal.station.lineId,
        stationId: proposal.station.stationId,
        about: 'judge-claims',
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
