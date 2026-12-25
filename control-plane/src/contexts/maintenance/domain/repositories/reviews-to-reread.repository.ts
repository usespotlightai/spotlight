import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REVIEWS_TO_REREAD = Symbol('REVIEWS_TO_REREAD');

export interface ReviewPlace {
  readonly id: CorrectionId;
  readonly workspaceId: WorkspaceId;
}

// Agents' reviews recorded or classified before grouping told the reviewer's own words from what Spotlight found under its note, or from how it asked the agent to check the work again, until they are read again in the reviewer's own words (R11-P3-59).
export interface ReviewsToRereadRepository {
  // Where those due by `now` are, the oldest first, without those of `except`. Not themselves, so that one that cannot be read holds up no other.
  due(
    limit: number,
    now: Date,
    except: readonly string[],
  ): Promise<readonly ReviewPlace[]>;
  // Null once it was read again.
  find(id: CorrectionId): Promise<Correction | null>;
  // A pattern holding it keeps its members a while: it is tried again at `at`.
  heldUntil(id: CorrectionId, at: Date): Promise<void>;
  reread(id: CorrectionId): Promise<void>;
}
