import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const LINES = Symbol('MAINTENANCE_LINES');

export interface MaintainedStation {
  readonly id: StationId;
  readonly name: string;
}

export interface MaintainedLine {
  readonly id: LineId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly name: string;
  readonly repositories: readonly string[];
  readonly enabled: boolean;
  readonly files: boolean;
  readonly maxOpen: number;
  readonly needsStation: boolean;
  readonly station: MaintainedStation | null;
  readonly stations: readonly MaintainedStation[];
}

export interface LinesPort {
  line(lineId: LineId): Promise<MaintainedLine | null>;
  all(): Promise<readonly MaintainedLine[]>;
}
