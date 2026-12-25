import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import {
  currentBaselineFor,
  needsBaseline,
} from '@replays/domain/services/baseline';
import type { ConfigPrice } from '@replays/domain/services/comparable-sample';
import { checkJudgingPart } from '@replays/domain/services/replay-check-plan';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { judgeIfSet } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class StartCheckReplays {
  constructor(
    private readonly checks: ReplayCheckRepository,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly sets: ReplaySetRepository,
    private readonly snapshots: LiveCandidates,
    private readonly prices: Pick<ReplayCalibrations, 'priceOf'>,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly judges: JudgesPort,
  ) {}

  started(event: ReplayCheckStarted): Promise<void> {
    return this.replayOf(event.checkId, event.change.by);
  }

  // A check's replay held for want of a judge starts once the team's judge is set.
  async judgeChanged(teamId: TeamId): Promise<void> {
    for (const check of await this.checks.ofTeam(teamId)) {
      if (!check.wasStopped && check.replayId) {
        await this.replayOf(check.id, ChangeActor.spotlight(check.workspaceId));
      }
    }
  }

  async replayOf(checkId: ReplayCheckId, by: ChangeActor): Promise<void> {
    const check = await this.checks.find(checkId);

    if (
      !check?.replayId ||
      check.wasStopped ||
      (await this.replays.find(check.replayId))
    ) {
      return;
    }

    const set = await this.sets.find(check.setId);
    const candidate = await this.candidates.find(check.candidateId);

    if (!set || set.isAtGoneStation || !candidate) {
      return;
    }

    const live =
      check.needsOwnBaseline &&
      needsBaseline(
        set,
        await this.replays.ofSet(set.id),
        check.liveHashes.scoring,
        check.baselineRepeats,
      )
        ? await this.snapshots.taken(set)
        : null;
    let wantedLive = false;

    try {
      const price = await this.prices.priceOf(
        set,
        check.threshold.ceiling.currency,
      );

      wantedLive = await this.replayed(check.id, candidate, live, price, by);
    } finally {
      if (live && !wantedLive) {
        await this.snapshots.release(live);
      }
    }
  }

  // Locks the check before its set, as whoever locks both does, so a stop comes either before the replay exists, and none starts, or after, and stops it.
  private replayed(
    checkId: ReplayCheckId,
    candidate: Candidate,
    live: Candidate | null,
    price: ConfigPrice | null,
    by: ChangeActor,
  ): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const check = await this.checks.locked(checkId);

      if (!check || check.wasStopped) {
        return false;
      }

      const set = await this.sets.locked(check.setId);
      const { replayId } = check;

      if (
        !set ||
        !replayId ||
        set.isAtGoneStation ||
        (await this.replays.find(replayId))
      ) {
        return false;
      }

      const runSubset = check.runSubsetIn(set.runs);
      const runs = runSubset ?? set.runs;

      if (runs.length === 0) {
        return false;
      }

      const ofSet = await this.replays.ofSet(set.id);
      const { scoring } = check.liveHashes;
      const wanting =
        live && needsBaseline(set, ofSet, scoring, check.baselineRepeats)
          ? {
              id: ReplayId.of(this.ids.generate()),
              candidate: live.asReplayed,
              ceiling: check.baselineCeiling,
              judgingPart: checkJudgingPart(check.baselineCeiling, price),
              repeats: check.baselineRepeats,
            }
          : null;

      // Held judging holds the start rather than failing it: it starts once the team's judge is set again.
      const judge = judgeIfSet(await this.judges.of(set.station.teamId));

      if (!judge) {
        return false;
      }

      await this.replays.add(
        Replay.start({
          judge,
          id: replayId,
          set: set.snapshot,
          candidate: candidate.asReplayed,
          baseline: false,
          ceiling: check.candidateCeiling,
          judgingPart: checkJudgingPart(check.candidateCeiling, price),
          unpricedRate: check.candidateUnpricedRunIn(
            runs.length * check.repeats,
          ),
          repeats: check.repeats,
          // A pull request for a pattern replays the pattern's tasks first, so they are compared within the ceiling.
          firstTasks: check.aim?.tasks ?? [],
          ...(runSubset ? { runSubset } : {}),
          pairwiseReferenceId: check.pairwiseReferenceFor(
            wanting
              ? wanting.id
              : (currentBaselineFor(set, ofSet, scoring, check.baselineRepeats)
                  ?.id ?? null),
          ),
          at: this.clock.now(),
          by,
          wanting,
        }),
      );

      return wanting !== null;
    });
  }
}
