export const PROPOSED_MEMORIES = Symbol('PROPOSED_MEMORIES');

export interface ProposedMemory {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly taskId: string;
  readonly runId: string;
  readonly notes: readonly number[];
  readonly body: string;
}

export interface ProposedMemoriesPort {
  propose(memory: ProposedMemory): Promise<string>;
}
