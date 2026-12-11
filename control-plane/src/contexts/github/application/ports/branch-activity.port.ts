import type { BranchPush } from '@github/domain/services/pushes-on-base';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ComparedCommitsDto {
  readonly headHoldsBase: boolean;
  // Old and new paths; none when GitHub cut the list short.
  readonly changed: readonly string[];
}

export const BRANCH_ACTIVITY = Symbol('BRANCH_ACTIVITY');

export interface BranchActivityPort {
  // The pushes GitHub took on the branch, back to the first one before `before` when given. Null when GitHub's activity does not reach that far, or Spotlight stopped paging before it did.
  pushesTo(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    before: number | null,
  ): Promise<readonly BranchPush[] | null>;
  compared(
    workspaceId: WorkspaceId,
    repository: Repository,
    base: string,
    head: string,
  ): Promise<ComparedCommitsDto>;
}
