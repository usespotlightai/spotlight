import type { AssistSessionWaitsPort } from '@assist/application/ports/assist-session-waits.port';
import type {
  JudgedRounds,
  JudgingWaitsPort,
} from '@replays/application/ports/judging-waits.port';
import type { QueuedRunStanding } from '@replays/domain/value-objects/calibration-wait';
import { queuedRunStandingOf } from '@replays/infrastructure/acl/queued-run-standing';
import {
  CHANGE_JUDGE_PURPOSE,
  changeSessionOf,
} from '@replays/infrastructure/judging/assist-rounds';

export class AssistJudgingWaits implements JudgingWaitsPort {
  constructor(private readonly sessions: AssistSessionWaitsPort) {}

  // By the keys the judge's sessions were ordered under, so a session of another judge or of an earlier try is not read.
  async of(asked: JudgedRounds): Promise<readonly QueuedRunStanding[]> {
    const waits = await this.sessions.waitsOf({
      workspaceId: asked.workspaceId.value,
      purpose: CHANGE_JUDGE_PURPOSE,
      keys: asked.rounds.map(
        (round) => changeSessionOf(round, asked.judge, asked.judgeProfile).key,
      ),
    });

    return waits.map(queuedRunStandingOf);
  }
}
