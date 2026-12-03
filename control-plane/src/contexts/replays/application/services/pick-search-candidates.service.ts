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
  canaryPickOf,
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
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { DEFAULT_CATASTROPHE_MARGIN } from '@replays/domain/value-objects/search-policy.vo';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class PickSearchCandidates {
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
  ) {}

  async searchEnded(event: SearchEnded): Promise<void> {
    if (event.state !== 'finished') {
      return;
    }

    const seen = await this.searches.find(event.searchId);

    if (!seen?.awaitsPick) {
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

    await this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(event.searchId);

      if (!search?.awaitsPick) {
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
      });
      const constraints = await this.pickConstraintsOf(
        search,
        stationGone,
        found,
        proofs,
        measured,
      );
      // Too few new tasks came to gate on: nothing proves the fix or refutes it.
      const pick: SearchPick = search.gateShort
        ? {
            outcome: 'declined',
            reason: 'inconclusive',
            compared: search.gate?.tasks.length ?? 0,
          }
        : search.aim?.provesOnCanary
          ? canaryPickOf(scores, standard.threshold, constraints)
          : gated
            ? patternPickOf(
                scores,
                gated.screens,
                standard.threshold,
                constraints,
              )
            : autoPickOf(
                scores,
                search.objective,
                standard.threshold,
                constraints,
              );

      await this.searches.save(search.picked({ ...pick, proofs }));
    });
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
    measured: boolean,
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
      // An unmeasured discordance sizes the bound but, as at readiness, only flags.
      requiresPower: this.calibrations.standard.refuses && measured,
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
