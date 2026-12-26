import { createContext, useContext } from 'react';

import type { CodeReview, ReviewSpot, ReviewThread } from '@/lib/review';

export interface Reviewing {
  readonly teamId: string;
  readonly taskId: string;
  readonly repository: string | null;
  /** The change on screen, which a review of it covers. */
  readonly changeStack: string | null;
  readonly review: CodeReview | undefined;
  readonly threads: readonly ReviewThread[];
  readonly composing: ReviewSpot | null;
  readonly composerAppears: boolean;
  compose(spot: ReviewSpot | null): void;
}

export const ReviewContext = createContext<Reviewing | null>(null);

export const useReviewing = (): Reviewing | null => useContext(ReviewContext);

export const StackTeamContext = createContext<string | null>(null);

export const useStackTeam = (): string | null => useContext(StackTeamContext);

export interface StackVisitor {
  readonly signedIn: boolean;
}

export const StackVisitorContext = createContext<StackVisitor | null>(null);

export const useStackVisitor = (): StackVisitor | null =>
  useContext(StackVisitorContext);
