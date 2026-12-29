import type { JudgesPort } from '@replays/application/ports/judges.port';
import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import { repickTurnAt } from '@replays/application/services/repick-turns';
import type { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import { CandidateVersionConflictError } from '@replays/domain/exceptions/candidate-version-conflict.error';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import { PatternSignalsUnreadError } from '@replays/domain/exceptions/pattern-signals-unread.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import { SearchVersionConflictError } from '@replays/domain/exceptions/search-version-conflict.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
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
  keptRouteOf,
  patternPickOf,
} from '@replays/domain/services/pattern-picks';
import {
  autoPickOf,
  type PickConstraints,
} from '@replays/domain/services/search-picks';
import { proofsOf } from '@replays/domain/services/search-proofs';
import { changesAmong, scoresOf } from '@replays/domain/services/search-scores';
import { changedScoresOf } from '@replays/domain/services/unchanged-candidates';
import { waitedLiveOf } from '@replays/domain/services/waiting-picks';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import {
  DEFAULT_GATE_TASKS,
  DEFAULT_GATE_WAIT_DAYS,
  type GateStop,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { searchesAreOff } from '@replays/domain/value-objects/search-policy.vo';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// Declines from before an undecided gate (a) was told apart are few, and only need a look now and then. So are picks that wait for another config pull request: the merge or close of that one picks them at once.
const RECONSIDER_EVERY_MS = 60 * 60 * 1000;

/**
 * Which pick of a finished search: the first one; one again of a decline as
 * not proven from before gate (a) told an undecided gate from a failed one;
 * or one again of a pick that waited for another config pull request at its
 * station, once that one merged or closed (R11-P1-104).
 */
type PickRound = 'first' | 'unproven' | 'waited';

// How often one pass makes a pick that waited again at a station: once more after a turn that ended in another decline, and no more, so it cannot loop.
const REPICK_PASSES = 2;

// An error that clears by itself: the pattern's signals are not read yet, or another change saved the same search, candidate or config pull request first. It counts against the pick for longer (Search.repickFailed).
const transient = (error: unknown): boolean =>
  error instanceof PatternSignalsUnreadError ||
  error instanceof SearchVersionConflictError ||
  error instanceof CandidateVersionConflictError ||
  error instanceof ConfigPullRequestVersionConflictError;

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
    private readonly thresholds: SearchThresholds,
    private readonly configs: StationConfigs,
    private readonly judges: JudgesPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async searchEnded(event: SearchEnded): Promise<void> {
    if (event.state === 'finished') {
      await this.pickFor(event.searchId, 'first');
    }
  }

  async gateSettled(searchId: SearchId): Promise<void> {
    await this.pickFor(searchId, 'first');
  }

  // A config pull request merged, closed or failed: the pick that waited for it at its station is made again, on the live config as it is now.
  async pullRequestSettled(pullRequestId: ConfigPullRequestId): Promise<void> {
    const settled = await this.pullRequests.find(pullRequestId);

    if (settled) {
      await this.pickWaitingAt(
        settled.station.stationId,
        await this.searches.repickCandidatesAt(settled.station.stationId),
      );
    }
  }

  // Declines made before an undecided gate (a) was told from a failed one: those with candidates to keep reopen their gate. Picks that waited for another config pull request are made again once it no longer is open, also those a missed event or an earlier release left waiting.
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
        await this.pickFor(search.id, 'unproven');
      } catch (error) {
        this.logger.warn(
          { err: error, searchId: search.id.value },
          'A search that declined its candidates as not proven could not be looked at again. Spotlight tries again later.',
        );
      }
    }

    const candidates = await this.searches.repickCandidates();
    const stations = new Map<string, StationId>(
      candidates.map((each) => [each.stationId.value, each.stationId]),
    );

    for (const stationId of stations.values()) {
      await this.pickWaitingAt(
        stationId,
        candidates.filter((each) => each.stationId.equals(stationId)),
      );
    }
  }

  // At a station where no config pull request is open or to open, the pick that has its turn is made again; one another search outranks ends as superseded (waitTurnOf). A turn that ends in another decline gives the next pick its turn in the same pass.
  private async pickWaitingAt(
    stationId: StationId,
    candidates: readonly StationSearchRead[],
  ): Promise<void> {
    let atStation = candidates;

    for (let pass = 0; pass < REPICK_PASSES; pass += 1) {
      const decided = await this.repickTurnOf(stationId, atStation);

      if (!decided) {
        return;
      }
      atStation = await this.searches.repickCandidatesAt(stationId);
    }
  }

  // Makes the pick that has its turn again; true only once it ended in a decline other than another wait, so the next pick can have its turn.
  private async repickTurnOf(
    stationId: StationId,
    candidates: readonly StationSearchRead[],
  ): Promise<boolean> {
    let turn: StationSearchRead | null = null;

    try {
      const found = await repickTurnAt(
        stationId,
        candidates,
        this.searches,
        this.pullRequests,
      );

      for (const outranked of found.superseded) {
        await this.transaction.inTransaction(async () => {
          const locked = await this.searches.locked(outranked.searchId);

          if (locked?.waitsForPullRequest) {
            await this.searches.save(locked.superseded(this.clock.now()));
          }
        });
      }
      for (const outranked of found.confirmed) {
        await this.transaction.inTransaction(async () => {
          const locked = await this.searches.locked(outranked.searchId);

          if (locked?.isSuperseded) {
            await this.searches.save(
              locked.supersededConfirmed(this.clock.now()),
            );
          }
        });
      }
      turn = found.turn;
      if (!turn) {
        return false;
      }
      const pick = await this.pickFor(turn.searchId, 'waited');

      return (
        pick?.outcome === 'declined' && pick.reason !== 'pull-request-open'
      );
    } catch (error) {
      this.logger.warn(
        { err: error, stationId: stationId.value },
        'A pick that waited for another config pull request could not be made again. Spotlight tries again later.',
      );
      if (turn) {
        await this.repickFailed(turn.searchId, !transient(error));
      }

      return false;
    }
  }

  private async repickFailed(
    searchId: SearchId,
    lasting: boolean,
  ): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        const locked = await this.searches.locked(searchId);

        if (locked && (locked.waitsForPullRequest || locked.isSuperseded)) {
          await this.searches.save(
            locked.repickFailed(this.clock.now(), lasting),
          );
        }
      });
    } catch (error) {
      this.logger.warn(
        { err: error, searchId: searchId.value },
        'Spotlight could not count a failed pick again.',
      );
    }
  }

  // The pick the search has after this round; null when it did not pick, or reopened its gate (a).
  private async pickFor(
    searchId: SearchId,
    round: PickRound,
  ): Promise<SearchPick | null> {
    const picks = (search: Search | null): search is Search => {
      if (search === null) {
        return false;
      }

      switch (round) {
        case 'first':
          return search.awaitsPick;
        case 'unproven':
          return (
            search.gate === null &&
            search.pick?.outcome === 'declined' &&
            search.pick.reason === 'pattern-not-proven'
          );
        case 'waited':
          return search.waitsForPullRequest || search.isSuperseded;
      }
    };
    const seen = await this.searches.find(searchId);

    if (!picks(seen)) {
      return null;
    }
    // A decline from before stays as it was said while its gate may not reopen, so nothing is scored for it.
    if (round === 'unproven' && (await this.stoppedMeanwhile(seen)) !== null) {
      return seen.pick;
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

    const sizing = await this.thresholds.sizingOf(seen);
    const threshold = this.thresholds.thresholdOf(
      seen,
      standard.threshold,
      sizing,
    );
    const regressionLimit = threshold?.limit ?? null;
    const gateTerms = await this.gateTermsOf(seen);
    // A pick made again is made on the live config as it is now.
    const live =
      round === 'waited'
        ? await this.configs.live(seen.station.lineId, seen.station.stationId)
        : null;

    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);

      if (!picks(search)) {
        return null;
      }

      const outcomes = (await this.replays.ofSearch(search.id)).map((each) =>
        each.outcome(),
      );
      const all = scoresOf(
        search,
        outcomes,
        standard.minGain,
        changesAmong(found),
      );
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
            ? patternPickOf(
                scores,
                gated.screens,
                threshold,
                constraints,
                search.stepsDownTheLadder,
              )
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
      // Gate (a) could not be decided: the candidates wait for new tasks to gate them on, or, for a pattern too rare to wait for, the best goes to a canary.
      const route = keptRouteOf(
        firstOf(kept) ?? null,
        search.aim !== null &&
          gatesOnNewTasks(provenAimOf(search.aim, gateTerms)),
        constraints.pullRequestOpen,
      );

      if (route !== null && 'kind' in route) {
        const now = this.clock.now();
        const why = await this.stoppedMeanwhile(search);

        // Also when it was stopped since it was scored.
        if (why !== null && round === 'unproven') {
          return search.pick;
        }

        const reopened = search.gateReopened(gateTerms, kept, now);
        const saved =
          why === 'turned-off'
            ? reopened.turnOff(now)
            : why === 'judge-changed'
              ? reopened.judgeChanged(now)
              : reopened;

        await this.searches.save(saved);
        return saved.pick;
      }
      // Looked at once: a decline that stays one is said as the pick reads it now, so it is not looked at again.
      if (round === 'unproven') {
        if (pick.outcome !== 'declined') {
          return search.pick;
        }

        const restated = search.declineRestated(
          { ...pick, proofs },
          this.clock.now(),
        );

        await this.searches.save(restated);
        return restated.pick;
      }

      const chosen: SearchPick = { ...(route ?? pick), proofs };

      if (round === 'waited') {
        const again = search.repicked(
          chosen,
          waitedLiveOf(search, chosen, found, live),
          this.clock.now(),
        );

        if (again !== search) {
          await this.searches.save(again);
        }
        return again.pick;
      }

      const picked = search.picked(chosen, this.clock.now());

      await this.searches.save(picked);
      return picked.pick;
    });
  }

  // Turning searches off and setting another judge stop only searches that run replays. This one ran none between its end and its pick, so it may have been passed over.
  private async stoppedMeanwhile(
    search: Search,
  ): Promise<Extract<GateStop, 'turned-off' | 'judge-changed'> | null> {
    const { lineId, stationId } = search.station;
    const settings = await this.lines.stationSettings(lineId, stationId);

    if (searchesAreOff(settings)) {
      return 'turned-off';
    }

    const reading = await this.judges.of(search.teamId);
    const seed = await this.replays.find(search.seed.replay.replayId);

    return reading.status === 'set' && seed?.wasJudgedByAnother(reading.judge)
      ? 'judge-changed'
      : null;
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
      !search.stillPicks(proposal.candidateId) ||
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

    if (
      await this.opened(
        search,
        proposal,
        station,
        event.by ?? ChangeActor.spotlight(search.workspaceId),
      )
    ) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(search.id);

      if (
        locked?.stillPicks(proposal.candidateId) &&
        !(await this.pullRequests.forCandidate(search.id, proposal.candidateId))
      ) {
        await this.searches.save(
          locked.pickWithdrawn('pull-request-open', this.clock.now()),
        );
      }
    });
  }

  private async opened(
    search: Search,
    proposal: SearchProposal,
    station: StationView,
    by: ChangeActor,
  ): Promise<boolean> {
    const { stationId } = search.station;

    if (await this.pullRequests.openAtStation(stationId)) {
      return false;
    }

    try {
      await this.transaction.inTransaction(async () => {
        const locked = await this.searches.locked(search.id);

        // Taken back since, or opened by another server that heard the same news.
        if (
          !locked?.stillPicks(proposal.candidateId) ||
          (await this.pullRequests.forCandidate(
            search.id,
            proposal.candidateId,
          ))
        ) {
          return;
        }

        await this.pullRequests.add(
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
            by,
          }),
        );

        // A pick made again has its config pull request now: it is no result to come any more (R11-P1-105).
        const opened = locked.pickOpened();

        if (opened !== locked) {
          await this.searches.save(opened);
        }
      });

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
