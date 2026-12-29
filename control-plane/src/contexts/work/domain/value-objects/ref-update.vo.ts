import type { BranchPushRefusal } from '@work/domain/value-objects/branch-push-refusal';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';

const HEADS = 'refs/heads/';

export type PushTarget =
  | { readonly kind: 'branch'; readonly branch: Branch }
  | BranchPushRefusal;

export class RefUpdate {
  private constructor(
    readonly ref: string,
    readonly from: CommitSha,
    readonly to: CommitSha,
    readonly rewrites: boolean,
  ) {}

  static of(input: {
    ref: string;
    from: string;
    to: string;
    rewrites?: boolean;
  }): RefUpdate {
    return new RefUpdate(
      input.ref,
      CommitSha.of(input.from),
      CommitSha.of(input.to),
      input.rewrites ?? true,
    );
  }

  get deletes(): boolean {
    return this.to.isNone;
  }

  get creates(): boolean {
    return this.from.isNone;
  }

  // The commit that the branch leaves for one that is not built on it. Null where the update only adds commits.
  get replaced(): CommitSha | null {
    return this.rewrites && !this.creates ? this.from : null;
  }

  // Whether this update is proven to have landed when its report was lost: its ref stood at `from` before the push and stands at `to` after it.
  // A head seen only after the push proves nothing, since someone else may have pushed it.
  landedBetween(before: CommitSha | null, after: CommitSha | null): boolean {
    return (
      !this.deletes &&
      (before ? before.equals(this.from) : this.creates) &&
      this.to.equals(after)
    );
  }

  get target(): PushTarget {
    const branch = this.branch;

    if (!branch) {
      return { kind: 'push-not-to-a-branch', ref: this.ref };
    }

    return this.deletes
      ? { kind: 'push-deletes-a-branch', branch }
      : { kind: 'branch', branch };
  }

  get branch(): Branch | null {
    return this.ref.startsWith(HEADS) && this.ref.length > HEADS.length
      ? Branch.of(this.ref.slice(HEADS.length))
      : null;
  }
}
