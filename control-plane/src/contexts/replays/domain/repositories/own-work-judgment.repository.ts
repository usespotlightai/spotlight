import type { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface OwnWorkJudgmentRepository {
  ofReplays(
    replayIds: readonly ReplayId[],
  ): Promise<readonly OwnWorkJudgment[]>;

  // The judgments of a run's work still waiting on the judge, newest first.
  pendingOf(original: RunId): Promise<readonly OwnWorkJudgment[]>;

  // Every judgment asked of a run's work, settled or not.
  ofOriginal(original: RunId): Promise<readonly OwnWorkJudgment[]>;

  // The newest judgment asked of a run's work, settled or not.
  newestOf(original: RunId): Promise<OwnWorkJudgment | null>;

  add(judgment: OwnWorkJudgment): Promise<void>;

  save(judgment: OwnWorkJudgment): Promise<void>;
}
