export const RETIREMENT_PROPOSALS = Symbol('MEMORY_RETIREMENT_PROPOSALS');

export interface ProposedRetirement {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly revisionId: string;
  readonly reason: string;
}

export type RetirementProposalOutcome =
  | { readonly outcome: 'proposed'; readonly retirementId: string }
  | { readonly outcome: 'refused'; readonly reason: string };

export interface OwnedMemory {
  readonly teamId: string;
  readonly revisionId: string;
}

/**
 * Where a retirement stands: waiting for its pull request, open for review, merged, or closed. Once the team closed
 * its pull request, it holds the memory back from another retirement for a while.
 */
export type RetirementReview =
  | { readonly state: 'pending'; readonly pullRequest: string | null }
  | { readonly state: 'applied'; readonly pullRequest: string }
  | {
      readonly state: 'rejected';
      readonly pullRequest: string | null;
      readonly decidedAt: Date;
      readonly heldUntil: Date;
    };

export interface RetirementProposalsPort {
  propose(retirement: ProposedRetirement): Promise<RetirementProposalOutcome>;

  latestReviewsOf(
    teamId: string,
    revisions: readonly string[],
  ): Promise<ReadonlyMap<string, RetirementReview>>;

  reviewIn(
    memory: OwnedMemory,
    retirementId: string,
  ): Promise<RetirementReview | null>;
}
