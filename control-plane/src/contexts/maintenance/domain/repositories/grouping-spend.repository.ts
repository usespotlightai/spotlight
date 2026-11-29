import type { GroupingSpend } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const GROUPING_SPENDS = Symbol('GROUPING_SPENDS');

export interface GroupingSpendRepository {
  of(teamId: TeamId, month: string): Promise<GroupingSpend | null>;
  holding(teamId: TeamId, session: string): Promise<GroupingSpend | null>;
  month(input: {
    teamId: TeamId;
    workspaceId: WorkspaceId;
    at: Date;
  }): Promise<GroupingSpend>;
  save(spend: GroupingSpend): Promise<void>;
  ofTeam(teamId: TeamId): Promise<GroupingSpend[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<GroupingSpend[]>;
  remove(spend: GroupingSpend): Promise<void>;
}
