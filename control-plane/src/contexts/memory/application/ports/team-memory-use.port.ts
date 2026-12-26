export const TEAM_MEMORY_USE = Symbol('TEAM_MEMORY_USE');

export interface MemoryUseWindow {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly from: Date;
  readonly to: Date;
}

/** A memory the team forgot in the window: a pull request that deleted its file merged, or the team removed it first. */
interface ForgottenMemory {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
  readonly reason: string;
  readonly at: Date;
}

export interface TeamMemoryUse {
  readonly standingCount: number;
  readonly forgotten: readonly ForgottenMemory[];
}

/** A revision of a memory file: its key and its text. */
export interface DescribedMemory {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
}

export interface TeamMemoryStanding extends DescribedMemory {
  readonly standing: boolean;
  readonly standingSince: Date;
}

export interface TeamMemoryUsePort {
  between(window: MemoryUseWindow): Promise<TeamMemoryUse>;

  described(
    workspaceId: string,
    revisions: readonly string[],
  ): Promise<readonly DescribedMemory[]>;

  standing(
    workspaceId: string,
    teamId: string,
    revisions: readonly string[],
  ): Promise<readonly TeamMemoryStanding[]>;
}
