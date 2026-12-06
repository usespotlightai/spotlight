import type { StationDelivers } from '@maintenance/domain/services/filing-station';
import type { ConfigSource } from '@maintenance/domain/value-objects/config-source';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const LINES = Symbol('MAINTENANCE_LINES');

export interface MaintainedStation {
  readonly id: StationId;
  readonly name: string;
  // The live prompt of the station, to tell when it asks for what a pattern finds.
  readonly prompt: string | null;
  readonly delivers: StationDelivers;
  // What a person filing a task here should know about how it reaches a pull request; null when it opens one itself.
  readonly deliveryNote: string | null;
}

export interface MaintainedLine {
  readonly id: LineId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly name: string;
  readonly repositories: readonly string[];
  readonly enabled: boolean;
  readonly files: boolean;
  // It files its station patterns to station searches by itself too.
  readonly searches: boolean;
  // Maintenance tasks and station searches fill slots apart, so that slow tasks never hold back a search.
  readonly maxOpen: number;
  readonly searchMaxOpen: number;
  readonly needsStation: boolean;
  // What a person should know about the maintenance station, as when it cannot open a pull request itself.
  readonly stationWarning: string | null;
  // How the maintenance station's tasks reach a pull request; null without one.
  readonly stationDelivers: StationDelivers | null;
  readonly station: MaintainedStation | null;
  readonly stations: readonly MaintainedStation[];
  // The Terraform that the station config of the line comes from, when the line names it.
  readonly source: ConfigSource | null;
}

export interface LinesPort {
  line(lineId: LineId): Promise<MaintainedLine | null>;
  all(): Promise<readonly MaintainedLine[]>;
  countOfTeam(teamId: TeamId): Promise<number>;
}
