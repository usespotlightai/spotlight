import type { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// What one judging session of a search's replay run cost.
export interface SearchJudgeSpend {
  readonly workspaceId: WorkspaceId;
  readonly purpose: string;
  readonly key: string;
  readonly searchId: SearchId;
  readonly spent: Money;
  readonly at: Date;
}

export interface SearchJudgeSpendRepository {
  // One spend a session: a later report of the session replaces the earlier one.
  record(spend: SearchJudgeSpend): Promise<void>;

  ofSearches(ids: readonly SearchId[]): Promise<readonly SearchJudgeSpend[]>;
}
