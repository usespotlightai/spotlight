import type { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

type HappeningState = 'raised' | 'resolved';

export interface HappeningPayload {
  readonly happening: Happening;
  readonly summary: string;
  readonly answers: boolean;
  /** Whether Spotlight wrote all of the happening's message, so that it may answer what a run asks. */
  readonly spotlightAuthored?: boolean;
  readonly state: HappeningState;
  readonly closedPullRequest?: PullRequestUrl | null;
  readonly closedUnmerged?: boolean;
  readonly closedByBot?: boolean;
  readonly closedAt?: Date | null;
}
