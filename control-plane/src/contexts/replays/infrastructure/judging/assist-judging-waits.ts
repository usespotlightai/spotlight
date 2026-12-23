import type { AssistSessionWaitsPort } from '@assist/application/ports/assist-session-waits.port';
import type { JudgingWaitsPort } from '@replays/application/ports/judging-waits.port';
import { CHANGE_JUDGE_PURPOSE } from '@replays/infrastructure/judging/assist-rounds';
import type { RunWaitFact } from '@runs/application/ports/run-facts.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class AssistJudgingWaits implements JudgingWaitsPort {
  constructor(private readonly sessions: AssistSessionWaitsPort) {}

  // A judging session is based on the run it judges.
  of(
    workspaceId: WorkspaceId,
    judged: readonly RunId[],
  ): Promise<readonly RunWaitFact[]> {
    return this.sessions.waitsOf({
      workspaceId: workspaceId.value,
      purpose: CHANGE_JUDGE_PURPOSE,
      basedOnRuns: judged.map((each) => each.value),
    });
  }
}
