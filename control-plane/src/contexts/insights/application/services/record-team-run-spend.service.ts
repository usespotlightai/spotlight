import type { DeletionsPort } from '@insights/application/ports/deletions.port';
import type { SpendSourcesPort } from '@insights/application/ports/spend-sources.port';
import type { TeamRunSpendPort } from '@insights/application/ports/team-run-spend.port';
import type { RunRequester } from '@insights/application/ports/work.port';
import {
  type RunUsageReceived,
  runUsageOf,
} from '@insights/application/services/record-run-usage-summary.service';
import { FactOwner } from '@insights/domain/value-objects/fact-owner.vo';
import { countedFromWork } from '@insights/domain/value-objects/spend-purpose';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface TeamRunUsageReceived extends RunUsageReceived {
  readonly requester: RunRequester & { readonly team: string | null };
  readonly attempt: number;
}

export class RecordTeamRunSpend {
  constructor(
    private readonly sources: SpendSourcesPort,
    private readonly spending: TeamRunSpendPort,
    private readonly deletions: DeletionsPort,
    private readonly transaction: TransactionPort,
  ) {}

  async usageRecorded(event: TeamRunUsageReceived, at: Date): Promise<void> {
    const { team } = event.requester;

    if (team === null || countedFromWork(event.requester)) {
      return;
    }

    const runId = RunId.of(event.runId);
    const source = await this.sources.sourceOf(event.requester);

    const usage = runUsageOf(event);
    const workspaceId = WorkspaceId.of(event.workspaceId);
    const teamId = TeamId.of(team);

    await this.transaction.inTransaction(async () => {
      const tombstones = await this.deletions.tombstonesOf(
        FactOwner.of(workspaceId, { teamId }),
      );

      if (!tombstones.acceptsFacts) {
        return;
      }

      await this.spending.spent({
        runId,
        workspaceId,
        teamId,
        source,
        attempt: event.attempt,
        harnessSpend: usage.harnessSpend,
        metered: usage.metered,
        spentAt: at,
      });
    });
  }
}
