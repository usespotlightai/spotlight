import type { RecordReplayVerdict } from '@replays/application/services/record-replay-verdict.service';
import type { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import type { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { JUDGED_BEFORE_TEAM_JUDGES } from '@replays/domain/value-objects/team-judge.vo';

export class RequestReplayRejudging {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly judgings: RequestChangeJudging,
    private readonly verdicts: RecordReplayVerdict,
  ) {}

  async requested(event: ReplayRejudgingRequested): Promise<void> {
    const replay = await this.replays.find(event.replayId);
    const ordered = await this.judgings.requeue(
      event.run,
      replay?.judgedBy ?? JUDGED_BEFORE_TEAM_JUDGES,
    );

    if (ordered !== 'requested') {
      await this.verdicts.rejudgingFailed(event.run, 'errored');
    }
  }
}
