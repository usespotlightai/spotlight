import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// One judging of a run, whichever try of it runs.
export interface RunJudging {
  readonly runId: RunId;
  readonly judging: JudgingAttempt;
}
