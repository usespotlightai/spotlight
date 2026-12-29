import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { JudgingWaitsPort } from '@replays/application/ports/judging-waits.port';
import type { RunsPort } from '@replays/application/ports/runs.port';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import { calibrationWaitOf } from '@replays/domain/services/calibration-wait';
import type {
  CalibrationWait,
  QueuedRunStanding,
} from '@replays/domain/value-objects/calibration-wait';
import { judgingWith } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

/** Reads how a calibration's queued runs stand, for the rule that says what keeps it from going on. */
export class CalibrationWaits {
  constructor(
    private readonly runs: Pick<RunsPort, 'waitsOf'>,
    private readonly judging: JudgingWaitsPort,
    private readonly judges: JudgesPort,
    private readonly judgings: Pick<ChangeJudgingRepository, 'pendingOf'>,
    private readonly ownWork: Pick<OwnWorkJudgmentRepository, 'ofReplays'>,
    private readonly clock: ClockPort,
  ) {}

  async of(replay: Replay): Promise<CalibrationWait | null> {
    const [judging, replaying] = await Promise.all([
      this.judgingOf(replay),
      this.runs.waitsOf(replay.runsInFlight),
    ]);

    return calibrationWaitOf(replay, { judging, replay: replaying });
  }

  // A judging is held, with no session to wait on, while the team has no judge that can judge.
  private async judgingOf(
    replay: Replay,
  ): Promise<readonly QueuedRunStanding[]> {
    const ownWork = await this.ownWork.ofReplays([replay.id]);
    const pending = await this.judgings.pendingOf([
      ...replay.awaitedJudgings,
      ...ownWork.flatMap((each) => each.awaitedJudging ?? []),
    ]);
    const now = this.clock.now();
    const rounds = pending.flatMap((each) => each.awaitedRound(now) ?? []);

    if (rounds.length === 0) {
      return [];
    }

    const usable = judgingWith(await this.judges.of(replay.teamId));

    return usable
      ? this.judging.of({
          workspaceId: replay.workspaceId,
          judge: usable.judge,
          judgeProfile: usable.profile,
          rounds,
        })
      : [];
  }
}
