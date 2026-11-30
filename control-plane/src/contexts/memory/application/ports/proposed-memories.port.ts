export const PROPOSED_MEMORIES = Symbol('PROPOSED_MEMORIES');

type ProposedMemoryCitation =
  | { readonly from: 'person'; readonly notes: readonly number[] }
  | { readonly from: 'run'; readonly steps: readonly number[] };

export interface ProposedMemory {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly taskId: string;
  readonly runId: string;
  readonly cites: ProposedMemoryCitation;
  readonly body: string;
}

export interface ProposedMemoriesPort {
  propose(memory: ProposedMemory): Promise<string>;
}
