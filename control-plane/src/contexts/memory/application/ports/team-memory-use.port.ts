export const TEAM_MEMORY_USE = Symbol('TEAM_MEMORY_USE');

export interface MemoryUseWindow {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly from: Date;
  readonly to: Date;
}

interface FlaggedMemory {
  readonly memoryId: string;
  readonly handle: string;
  readonly body: string;
  readonly reason: string | null;
  readonly by: string | null;
  readonly at: Date;
}

export interface TeamMemoryUse {
  readonly activeCount: number;
  readonly flagged: readonly FlaggedMemory[];
}

export interface DescribedMemory {
  readonly memoryId: string;
  readonly handle: string;
  readonly body: string;
}

export interface TeamMemoryStanding extends DescribedMemory {
  readonly active: boolean;
  readonly activeSince: Date;
}

export interface TeamMemoryUsePort {
  between(window: MemoryUseWindow): Promise<TeamMemoryUse>;

  described(
    workspaceId: string,
    memories: readonly string[],
  ): Promise<readonly DescribedMemory[]>;

  standing(
    workspaceId: string,
    teamId: string,
    memories: readonly string[],
  ): Promise<readonly TeamMemoryStanding[]>;
}
