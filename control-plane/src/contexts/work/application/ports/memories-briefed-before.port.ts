import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';
import type {
  BriefedContext,
  BriefingSelection,
  TouchedFile,
} from '@work/application/ports/team-memories.port';

export const MEMORIES_BRIEFED_BEFORE = Symbol('MEMORIES_BRIEFED_BEFORE');

export interface NamedMemory {
  readonly id: string;
  readonly key: string;
}

/** A planned change's memory sets, to brief a candidate's run with in place of those that stand at their scopes. */
export interface PlannedBriefing {
  readonly workspaceId: WorkspaceId;
  readonly about: string;
  touched(): Promise<readonly TouchedFile[]>;
  readonly memories: readonly PlannedMemorySet[];
}

export interface MemoriesBriefedBeforePort {
  again(
    briefing: BriefedContext,
    chosen: {
      readonly briefed: readonly NamedMemory[];
      readonly omitted: readonly NamedMemory[];
    },
    asOf: Date,
    planned: PlannedBriefing | null,
  ): Promise<BriefingSelection>;
}
