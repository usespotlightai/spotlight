export const RETIREMENT_PROPOSALS = Symbol('MEMORY_RETIREMENT_PROPOSALS');

export interface ProposedRetirement {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly memoryId: string;
  readonly reason: string;
}

export type RetirementProposalOutcome =
  | { readonly outcome: 'proposed'; readonly upkeepId: string }
  | { readonly outcome: 'refused'; readonly reason: string };

export interface OwnedMemory {
  readonly teamId: string;
  readonly memoryId: string;
}

export type RetirementReview =
  | { readonly state: 'pending' | 'approved' | 'applied' | 'lapsed' }
  | {
      readonly state: 'rejected';
      readonly decidedAt: Date;
      readonly decidedBy: string;
      readonly heldUntil: Date;
    };

export interface RetirementProposalsPort {
  propose(retirement: ProposedRetirement): Promise<RetirementProposalOutcome>;

  latestReviewOf(memory: OwnedMemory): Promise<RetirementReview | null>;

  reviewIn(
    memory: OwnedMemory,
    upkeepId: string,
  ): Promise<RetirementReview | null>;
}
