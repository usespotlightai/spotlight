import type { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import type { MeteredSpend } from '@insights/domain/value-objects/metered-spend.vo';
import type { Money } from '@insights/domain/value-objects/run-usage.vo';
import type { SpendSource } from '@insights/domain/value-objects/spend-purpose';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** What a run Spotlight ran for a team cost, outside its stations and Agent chats. */
export interface TeamRunSpend {
  readonly runId: RunId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly source: SpendSource;
  /** The usage of a later attempt covers the earlier ones too. */
  readonly attempt: number;
  readonly harnessSpend: Money | null;
  readonly metered: MeteredSpend;
  readonly spentAt: Date;
}

export interface TeamRunSpendPort {
  /** Keeps what the run cost, as of its latest attempt; a later word on the same attempt replaces the earlier. */
  spent(run: TeamRunSpend): Promise<void>;

  removeIn(scope: DeletionScope): Promise<void>;
}
