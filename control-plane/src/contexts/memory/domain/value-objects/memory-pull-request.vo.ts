import {
  MEMORY_PULL_REQUEST_LIFECYCLE,
  type MemoryPullRequestState,
} from '@memory/domain/lifecycles/memory-pull-request.lifecycle';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

/**
 * A pull request Spotlight opened to write memories into one repository. It is held once a person pushed to its
 * branch: Spotlight then leaves it as it is, so a proposal in it is changed only by hand.
 */
export interface MemoryPullRequest {
  readonly repository: Repository;
  readonly branch: string;
  readonly number: number;
  readonly url: PullRequestUrl;
  readonly state: MemoryPullRequestState;
  readonly held: boolean;
}

/** A pull request as a drafting found it on the code host. */
export type DraftedMemoryPullRequest = Omit<
  MemoryPullRequest,
  'state' | 'held'
>;

const isCurrent = (pullRequest: MemoryPullRequest): boolean =>
  pullRequest.state === 'open' || pullRequest.state === 'closing';

/**
 * Every pull request of one proposal set, settled ones too, so a late merge or close still finds its own: at most
 * one current (open or closing) per repository, each from its own branch.
 */
export class MemoryPullRequests {
  private constructor(readonly all: readonly MemoryPullRequest[]) {}

  static none(): MemoryPullRequests {
    return new MemoryPullRequests([]);
  }

  static of(all: readonly MemoryPullRequest[]): MemoryPullRequests {
    const twice = (key: (each: MemoryPullRequest) => string) =>
      new Set(all.map(key)).size !== all.length;

    if (twice((each) => each.url.value)) {
      throw new InconsistentStateError(
        'memory proposal set',
        'has the same pull request twice',
      );
    }

    if (twice((each) => `${each.repository.value} ${each.branch}`)) {
      throw new InconsistentStateError(
        'memory proposal set',
        'has two pull requests from one branch',
      );
    }

    const current = all.filter(isCurrent);

    if (
      new Set(current.map((each) => each.repository.value)).size !==
      current.length
    ) {
      throw new InconsistentStateError(
        'memory proposal set',
        'has two current pull requests in one repository',
      );
    }

    return new MemoryPullRequests(all);
  }

  /** The pull request open or closing in the repository, if any. */
  in(repository: Repository): MemoryPullRequest | null {
    return (
      this.all.find(
        (each) => isCurrent(each) && each.repository.equals(repository),
      ) ?? null
    );
  }

  get current(): readonly MemoryPullRequest[] {
    return this.all.filter(isCurrent);
  }

  get open(): readonly MemoryPullRequest[] {
    return this.all.filter((each) => each.state === 'open');
  }

  get closing(): readonly MemoryPullRequest[] {
    return this.all.filter((each) => each.state === 'closing');
  }

  holds(url: PullRequestUrl): boolean {
    return this.all.some((each) => each.url.equals(url));
  }

  /** The pull request at this address is open, or marked closing but not closed yet. */
  isCurrent(url: PullRequestUrl): boolean {
    return this.all.some((each) => each.url.equals(url) && isCurrent(each));
  }

  /** The branch a new pull request in the repository comes from: the first takes the base name, later ones a number. */
  branchFor(repository: Repository, base: string): string {
    const current = this.in(repository);

    if (current) {
      return current.branch;
    }

    const before = this.all.filter((each) =>
      each.repository.equals(repository),
    ).length;

    return before === 0 ? base : `${base}-${before + 1}`;
  }

  /**
   * Takes in a pull request a drafting wrote, or found held: the open one of its repository again, or a new one.
   * A closing one takes nothing more.
   */
  drafted(
    pullRequest: DraftedMemoryPullRequest,
    held: boolean,
  ): MemoryPullRequests {
    const current = this.in(pullRequest.repository);

    if (
      current &&
      (current.state !== 'open' || !current.url.equals(pullRequest.url))
    ) {
      throw new InconsistentStateError(
        'memory proposal set',
        'drafted into a repository whose current pull request is closing or another',
      );
    }

    return current
      ? this.replaced(current, { ...current, held })
      : MemoryPullRequests.of([
          ...this.all,
          { ...pullRequest, state: 'open', held },
        ]);
  }

  /** The current pull request of the repository is held by a person's commits. */
  isHeld(repository: Repository): boolean {
    return this.in(repository)?.held ?? false;
  }

  /**
   * Notes that a person pushed to the current pull request at this address. One marked closing stays open: the
   * person's commits are theirs to keep or close.
   */
  heldBy(url: PullRequestUrl): MemoryPullRequests {
    const found = this.all.find(
      (each) => each.url.equals(url) && isCurrent(each),
    );

    if (!found || (found.held && found.state === 'open')) {
      return this;
    }

    return this.replaced(found, {
      ...found,
      state:
        found.state === 'closing'
          ? MEMORY_PULL_REQUEST_LIFECYCLE.next('keep', found.state)
          : found.state,
      held: true,
    });
  }

  heldAt(url: PullRequestUrl): MemoryPullRequest | null {
    return (
      this.all.find(
        (each) => each.url.equals(url) && isCurrent(each) && each.held,
      ) ?? null
    );
  }

  /** Marks the open pull request of the repository closing, since nothing is left for it. */
  emptied(repository: Repository): MemoryPullRequests {
    const current = this.in(repository);

    return current?.state === 'open'
      ? this.replaced(current, {
          ...current,
          state: MEMORY_PULL_REQUEST_LIFECYCLE.next('empty', current.state),
        })
      : this;
  }

  settled(url: PullRequestUrl, merged: boolean): MemoryPullRequests {
    const current = this.all.find((each) => each.url.equals(url));

    return current === undefined || !isCurrent(current)
      ? this
      : this.replaced(current, {
          ...current,
          state: MEMORY_PULL_REQUEST_LIFECYCLE.next(
            merged ? 'merge' : 'close',
            current.state,
          ),
        });
  }

  private replaced(
    before: MemoryPullRequest,
    after: MemoryPullRequest,
  ): MemoryPullRequests {
    return MemoryPullRequests.of(
      this.all.map((each) => (each.url.equals(before.url) ? after : each)),
    );
  }
}
