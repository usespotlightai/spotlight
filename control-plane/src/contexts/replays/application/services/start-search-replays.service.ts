import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { runShareOf } from '@replays/domain/services/model-price-share';
import { calibrationOrderOf } from '@replays/domain/services/replay-calibration';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { judgeIfSet } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class StartSearchReplays {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly sets: ReplaySetRepository,
    private readonly uncorrected: Pick<UncorrectedRuns, 'among'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly judges: JudgesPort,
  ) {}

  async planned(event: SearchReplaysPlanned): Promise<void> {
    for (const replayId of event.replayIds) {
      await this.start(event.searchId, replayId);
    }
  }

  // A replay held for want of a judge starts once the team's judge is set.
  async judgeChanged(teamId: TeamId): Promise<void> {
    for (const search of await this.searches.awaitingReplaysOfTeam(teamId)) {
      await this.held(search);
    }
  }

  // Those of a search that wait to start, whatever kept them: no judge, or an event that was missed.
  async held(search: Search): Promise<void> {
    if (search.runsReplays) {
      for (const replayId of search.startableReplays) {
        await this.start(search.id, replayId);
      }
    }
  }

  private start(searchId: SearchId, replayId: ReplayId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      // Locked first, so an event and a look at the search at once start it once.
      const search = await this.searches.locked(searchId);

      if (await this.replays.find(replayId)) {
        return;
      }

      const seed =
        search && !search.seed.replay.is(replayId)
          ? await this.replays.find(search.seed.replay.replayId)
          : null;
      const compared = search?.comparedCandidateOf(replayId) ?? null;
      const changes = compared
        ? ((await this.candidates.find(compared))?.changedFrom.changes ?? [])
        : [];
      const terms = search?.runsReplays
        ? search.plannedReplay(
            replayId,
            seed?.ranOriginals ?? null,
            runShareOf(changes),
          )
        : null;

      if (
        !search ||
        !terms ||
        !search.startableReplays.some((each) => each.equals(replayId))
      ) {
        return;
      }

      const set = await this.sets.locked(search.setId);
      const candidate = await this.candidates.find(terms.candidateId);

      if (!set) {
        return;
      }
      if (!candidate) {
        throw new InconsistentStateError(
          'search',
          `${search.id.value} replays candidate ${terms.candidateId.value}, which is gone`,
        );
      }

      // Read only for a replay that calibrates (R10-22).
      const calibrationOrder = terms.calibration
        ? calibrationOrderOf(
            set.entries,
            await this.uncorrected.among(set.runs),
          )
        : [];

      // Held judging holds the start rather than failing it: it starts once the team's judge is set again.
      const judge = judgeIfSet(await this.judges.of(set.station.teamId));

      if (!judge) {
        return;
      }

      await this.replays.add(
        Replay.start({
          judge,
          id: replayId,
          set: set.snapshot,
          candidate: candidate.asReplayed,
          baseline: terms.baseline,
          ceiling: terms.ceiling,
          unpricedRate: terms.unpricedRate,
          repeats: terms.repeats,
          calibration: terms.calibration,
          ...(terms.runSubset ? { runSubset: terms.runSubset } : {}),
          pairwiseReferenceId: terms.pairwiseReferenceId,
          searchId: search.id,
          firstTasks: search.firstTasksOf(replayId, calibrationOrder),
          patternClaim: search.aim?.judgedClaim ?? null,
          claimMarks: search.aim?.claimMarks ?? null,
          at: this.clock.now(),
          by: ChangeActor.spotlight(search.workspaceId),
        }),
      );
    });
  }
}
