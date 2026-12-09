import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import {
  type AskingRun,
  correctedAtItsAsk,
} from '@replays/domain/services/corrected-at-ask';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class CorrectedAtTheirAsk {
  constructor(
    private readonly trialableRuns: TrialableRunsPort,
    private readonly corrections: CorrectedRunsPort,
  ) {}

  async among(runs: readonly AskingRun[]): Promise<ReadonlySet<string>> {
    const asking = runs.filter((each) => each.sentBackOnly);

    if (asking.length === 0) {
      return new Set();
    }

    const replies = await this.corrections.correctingRepliesAmong(
      asking.map((each) => each.runId),
    );

    return new Set(
      asking
        .filter((each) => correctedAtItsAsk(each, replies))
        .map((each) => each.runId.value),
    );
  }

  async is(workspaceId: WorkspaceId, run: RunId): Promise<boolean> {
    const summary = firstOf(
      await this.trialableRuns.runSummaries(workspaceId, [run]),
    );

    return summary !== undefined && (await this.among([summary])).size > 0;
  }
}
