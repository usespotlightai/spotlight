import type { Line } from '@lines/domain/aggregates/line.aggregate';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface LineRepository {
  add(line: Line): Promise<void>;

  save(line: Line): Promise<void>;

  find(id: LineId): Promise<Line | null>;

  // The line without a stored repository whose name is none, which `find` refuses: for its deletion, or a change that writes all its repositories anew.
  findToReplace(id: LineId): Promise<Line | null>;

  // The lines as `findToReplace` reads them, so that one of them keeps no other from being changed.
  ofTeam(teamId: TeamId): Promise<readonly Line[]>;

  withDefaultAssignee(
    workspaceId: WorkspaceId,
    emails: readonly string[],
  ): Promise<readonly Line[]>;
}
