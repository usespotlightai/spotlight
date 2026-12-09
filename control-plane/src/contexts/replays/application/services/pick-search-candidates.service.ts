import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import { PatternSignalsUnreadError } from '@replays/domain/exceptions/pattern-signals-unread.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import {
  gateDecides,
  gatesOnNewTasks,
  provenAimOf,
} from '@replays/domain/services/pattern-gate';
import {
  canaryPickOf,
  keptForGateOf,
  patternPickOf,
} from '@replays/domain/services/pattern-picks';
import {
  autoPickOf,
  type PickConstraints,
} from '@replays/domain/services/search-picks';
import { proofsOf } from '@replays/domain/services/search-proofs';
import { scoresOf } from '@replays/domain/services/search-scores';
import { changedScoresOf } from '@replays/domain/services/unchanged-candidates';
import type {
  CandidateProof,
  ControlSizing,
} from '@replays/domain/value-objects/candidate-proof';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import {
  DEFAULT_GATE_TASKS,
  DEFAULT_GATE_WAIT_DAYS,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { DEFAULT_CATASTROPHE_MARGIN } from '@replays/domain/value-objects/search-policy.vo';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// Declines from before an undecided gate (a) was told apart are few, and only need a look now and then.
const RECONSIDER_EVERY_MS = 60 * 60 * 1000;

export class PickSearchCandidates implements PendingJobsPort {
  readonly name = 'PickSearchCandidates';

  #reconsideredAt: Date | null = null;

  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly candidates: CandidateRepository,
    private readonly schedules: StationSearchScheduleRepository,
    private readonly healths: SetHealths,
    private readonly signalled: SignalledReplays,
    private readonly lines: LinesPort,
    private readonly calibrations: ReplayCalibrations,
    private readonly sets: ReplaySetRepository,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async searchEnded(event: SearchEnded): Promise<void> {
    if (event.state === 'finished') {
      await this.pickFor(event.searchId, false);
    }
  }

  gateSettled(searchId: SearchId): Promise<void> {
    return this.pickFor(searchId, false);
  }

  // Declines made before an undecided gate (a) was told from a failed one: those with candidates to keep reopen their gate.
  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#reconsideredAt &&
      now.getTime() - this.#reconsideredAt.getTime() < RECONSIDER_EVERY_MS
    ) {
      return;
    }

    this.#reconsideredAt = now;
    await this.reconsiderNow();
  }

  async reconsiderNow(): Promise<void> {
    // A station-wide pattern, or one at a quiet station, gates on its held-out tasks by design, not from before gate (a) waited for new ones.
    const undecided = (await this.searches.unprovenDeclines()).filter(
      (each) =>
        each.aim?.failureKind !== 'station-wide' &&
        each.aim?.quiet !== true &&
        (each.pick?.proofs ?? []).some(
          (proof) =>
            proof.pattern !== null &&
            !proof.pattern.passes &&
            !gateDecides(proof.pattern),
        ),
    );

    for (const search of undecided) {
      try {
        await this.pickFor(search.id, true);
      } catch (error) {
        this.logger.warn(
          { err: error, searchId: search.id.value },
          'A search that declined its candidates as not proven could not be looked at again. Spotlight tries again later.',
        );
      }
    }
  }

  // reconsidering: a finished pattern search that declined its candidates as not proven, before gate (a) told an undecided gate from a failed one.
  private async pickFor(
    searchId: SearchId,
    reconsidering: boolean,
  ): Promise<void> {
    const picks = (search: Search | null): search is Search =>
      search !== null &&
      (reconsidering
        ? search.gate === null &&
          search.pick?.outcome === 'declined' &&
          search.pick.reason === 'pattern-not-proven'
        : search.awaitsPick);
    const seen = await this.searches.find(searchId);

    if (!picks(seen)) {
      return;
    }

    const standard = await this.healths.standardAt(seen.station);
    const found = await this.candidates.findMany([
      seen.seed.candidateId,
      ...seen.proposals.map((each) => each.candidateId),
    ]);
    const seed = found.find((each) => each.id.equals(seen.seed.candidateId));

    if (!seed) {
      throw new InconsistentStateError('search', 'keeps its seed candidate');
    }
    const stationGone =
      (await this.lines.station(
        seen.station.lineId,
        seen.station.stationId,
      )) === null;
    // A gate short of tasks is inconclusive whatever its replays showed.
    const gated =
      seen.aim === null || seen.aim.provesOnCanary || seen.gateShort
        ? null
        : await this.signalled.gatesOf(
            seen,
            (await this.replays.ofSearch(seen.id)).map((each) =>
              each.outcome(),
            ),
          );

    if (
      seen.aim !== null &&
      !seen.aim.provesOnCanary &&
      !seen.gateShort &&
      gated === null
    ) {
      throw new PatternSignalsUnreadError(seen.id.value);
    }

    const { sizing, measured } = await this.sizingOf(seen);
    const regressionLimit = this.regressionLimitOf(
      seen,
      standard.threshold,
      measured ? sizing.discordance : null,
    );
    const threshold = standard.threshold?.under(regressionLimit) ?? null;
    const gateTerms = await this.gateTermsOf(seen);

    await this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);

      if (!picks(search)) {
        return;
      }

      const outcomes = (await this.replays.ofSearch(search.id)).map((each) =>
        each.outcome(),
      );
      const all = scoresOf(search, outcomes, standard.minGain);
      const scores = changedScoresOf(all, seed, found);
      const proofs = proofsOf({
        search,
        replays: outcomes,
        sizing,
        gates: gated?.gates ?? null,
        regressionLimit,
      });
      const constraints = await this.pickConstraintsOf(
        search,
        stationGone,
        found,
        proofs,
      );
      // Too few new tasks came to gate on: nothing proves the fix or refutes it.
      const pick: SearchPick = search.gateShort
        ? {
            outcome: 'declined',
            reason: 'inconclusive',
            compared: search.gate?.tasks.length ?? 0,
          }
        : search.aim?.provesOnCanary
          ? canaryPickOf(scores, threshold, constraints)
          : gated
            ? patternPickOf(scores, gated.screens, threshold, constraints)
            : autoPickOf(scores, search.objective, threshold, constraints);

      const kept =
        gated &&
        search.aim !== null &&
        !search.gateShort &&
        search.gate?.isReopened !== true &&
        pick.outcome === 'declined' &&
        pick.reason !== 'station-gone' &&
        pick.reason !== 'pull-request-open'
          ? keptForGateOf(scores, gated.screens, threshold, constraints).filter(
              (each) =>
                !constraints.rejected.some((rejected) => rejected.equals(each)),
            )
          : [];
      const best = firstOf(kept);

      // Gate (a) could not be decided: the candidates wait for new tasks to gate them on, or, for a pattern too rare to wait for, the best goes to a canary.
      const waits =
        search.aim !== null &&
        gatesOnNewTasks(provenAimOf(search.aim, gateTerms));

      if (best && waits) {
        await this.searches.save(
          search.gateReopened(gateTerms, kept, this.clock.now()),
        );
        return;
      }
      // Looked at once: a decline that stays one is said as the pick reads it now, so it is not looked at again.
      if (reconsidering) {
        if (pick.outcome === 'declined') {
          await this.searches.save(search.declineRestated({ ...pick, proofs }));
        }
        return;
      }

      const forCanary =
        best && !constraints.pullRequestOpen
          ? ({
              outcome: 'picked',
              candidateId: best,
              forCanary: true,
            } as const)
          : null;

      await this.searches.save(
        search.picked({ ...(forCanary ?? pick), proofs }),
      );
    });
  }

  // Gate (a) on new tasks: how many it waits for, and for how long, as the line sets them.
  private async gateTermsOf(
    search: Search,
  ): Promise<{ readonly needed: number; readonly waitDays: number }> {
    const { lineId, stationId } = search.station;
    const policy = (await this.lines.stationSettings(lineId, stationId))
      ?.search;

    return {
      needed: policy?.gateTasks ?? DEFAULT_GATE_TASKS,
      waitDays: policy?.gateWaitDays ?? DEFAULT_GATE_WAIT_DAYS,
    };
  }

  // The regression limit the pick holds candidates to: as the line writes it, else what the measured A/A noise allows on the split's tasks, else none.
  private regressionLimitOf(
    search: Search,
    threshold: ReplayThreshold | null,
    discordance: number | null,
  ): RegressionLimit | null {
    return (
      threshold?.limitOn(
        search.split.searchedTasks + search.split.heldOutTasks,
        discordance === null
          ? null
          : {
              discordance,
              repeats: {
                candidate: search.budget.repeats,
                seed: search.budget.seedRepeats,
              },
            },
      ) ?? null
    );
  }

  // Sized when the search picks: the A/A reading of the live config, the line's margin and the search's repeats.
  private async sizingOf(search: Search): Promise<{
    readonly sizing: ControlSizing;
    readonly measured: boolean;
  }> {
    const { lineId, stationId } = search.station;
    const set = await this.sets.find(search.setId);
    const margin =
      (await this.lines.stationSettings(lineId, stationId))?.search
        ?.catastropheMargin ?? DEFAULT_CATASTROPHE_MARGIN;

    return this.calibrations.controlSizingOf(
      set ? await this.calibrations.statusOf(set) : null,
      margin,
      { candidate: search.budget.repeats, seed: search.budget.seedRepeats },
    );
  }

  private async pickConstraintsOf(
    search: Search,
    stationGone: boolean,
    found: readonly Candidate[],
    proofs: readonly CandidateProof[],
  ): Promise<PickConstraints> {
    const { stationId } = search.station;
    const schedule = await this.schedules.ofStation(stationId);
    const pullRequestOpen = await this.pullRequests.openAtStation(stationId);
    const proposed = schedule
      ? await this.candidates.findMany(
          search.proposals.map((each) => each.candidateId),
        )
      : [];

    return {
      rejected: proposed
        .filter((each) => schedule?.hasRejected(each.fingerprint) === true)
        .map((each) => each.id),
      hiding: found.map((each) => ({
        candidateId: each.id,
        findings: each.search?.hiding ?? [],
      })),
      pullRequestOpen,
      stationGone,
      proofs,
    };
  }

  async candidatePicked(event: SearchCandidatePicked): Promise<void> {
    const search = await this.searches.find(event.searchId);
    const proposal = search?.proposals.find((each) =>
      each.candidateId.equals(event.candidateId),
    );

    if (
      !search ||
      !proposal ||
      (await this.pullRequests.forCandidate(search.id, proposal.candidateId))
    ) {
      return;
    }

    const station = await this.lines.station(
      search.station.lineId,
      search.station.stationId,
    );

    if (!station) {
      return;
    }

    if (await this.opened(search, proposal, station)) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(search.id);

      if (locked?.pick?.outcome === 'picked') {
        await this.searches.save(locked.pickWithdrawn('pull-request-open'));
      }
    });
  }

  private async opened(
    search: Search,
    proposal: SearchProposal,
    station: StationView,
  ): Promise<boolean> {
    const { stationId } = search.station;

    if (await this.pullRequests.openAtStation(stationId)) {
      return false;
    }

    try {
      await this.transaction.inTransaction(() =>
        this.pullRequests.add(
          ConfigPullRequest.pick({
            id: ConfigPullRequestId.of(this.ids.generate()),
            searchId: search.id,
            candidateId: proposal.candidateId,
            station: search.station,
            stationKey: station.key,
            candidateName: proposal.name,
            lineKey: station.lineKey,
            source: station.source,
            at: this.clock.now(),
            by: ChangeActor.spotlight(search.workspaceId),
          }),
        ),
      );

      return true;
    } catch (error) {
      if (!(error instanceof PullRequestOpenAtStationError)) {
        throw error;
      }

      return (
        (await this.pullRequests.forCandidate(
          search.id,
          proposal.candidateId,
        )) !== null
      );
    }
  }
}
