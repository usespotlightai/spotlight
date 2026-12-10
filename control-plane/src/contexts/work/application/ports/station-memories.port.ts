import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const STATION_MEMORIES = Symbol('STATION_MEMORIES');

/** A memory file that applies at a station, by its key and the digest of its text. */
export interface StationMemory {
  readonly key: string;
  readonly digest: string;
}

/** One scope of the team's memories as a plan leaves it: its files by name, or none when the plan removes its set. */
export interface PlannedMemorySet {
  readonly line: string | null;
  readonly station: string | null;
  readonly files: Readonly<Record<string, string>> | null;
}

export interface StationMemoriesPort {
  /** What applying the planned memory files would refuse, at changed.memories.<index>.files.<name>. */
  problemsIn(
    planned: readonly PlannedMemorySet[],
  ): readonly ConfigurationProblem[];

  /**
   * The memory files that stand for every run of the station: the team's, its line's and its own, by key. A planned
   * set takes the place of what stands at its scope.
   */
  standingAt(
    place: {
      readonly teamId: TeamId;
      readonly workspaceId: WorkspaceId;
      readonly lineId: string;
      readonly stationId: string;
    },
    planned: readonly PlannedMemorySet[],
  ): Promise<readonly StationMemory[]>;
}
