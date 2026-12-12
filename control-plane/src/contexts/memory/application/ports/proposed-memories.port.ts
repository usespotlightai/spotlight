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

/** The memory a proposal became once the pull request that wrote it merged: its revision and since when it stood. */
export interface ProposalStanding {
  readonly proposalId: string;
  readonly revisionId: string;
  readonly key: string;
  readonly standingSince: Date;
}

export interface ProposedMemoriesPort {
  propose(memory: ProposedMemory): Promise<string>;

  standingOf(
    teamId: string,
    proposalIds: readonly string[],
  ): Promise<readonly ProposalStanding[]>;
}
