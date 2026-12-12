import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const HANDBOOK = Repository.of('acme/handbook');
const API = Repository.of('acme/api');
const BRANCH = 'spotlight/memory-task0001';

const drafted = (number: number, branch = BRANCH, repository = HANDBOOK) => ({
  repository,
  branch,
  number,
  url: PullRequestUrl.of(
    `https://github.com/${repository.value}/pull/${number}`,
  ),
});

describe('the pull requests of a proposal set', () => {
  it('drafts a repository’s first one from the base branch, and redrafts it in place', () => {
    const first = MemoryPullRequests.none().drafted(drafted(1), false);
    const again = first.drafted(drafted(1), false);

    expect(first.branchFor(HANDBOOK, BRANCH)).toBe(BRANCH);
    expect(again.all).toEqual([{ ...drafted(1), state: 'open', held: false }]);
  });

  it('notes a pull request held once a person pushed to it, and lets go of the note once Spotlight writes it again', () => {
    const held = MemoryPullRequests.none().drafted(drafted(1), true);

    expect(held.isHeld(HANDBOOK)).toBe(true);
    expect(held.heldAt(drafted(1).url)?.number).toBe(1);
    expect(held.drafted(drafted(1), false).isHeld(HANDBOOK)).toBe(false);
    expect(
      held.settled(drafted(1).url, true).heldAt(drafted(1).url),
    ).toBeNull();
  });

  it('keeps a settled one, so a late merge still finds it, and opens the next from a numbered branch', () => {
    const settled = MemoryPullRequests.none()
      .drafted(drafted(1), false)
      .settled(drafted(1).url, true);

    expect(settled.in(HANDBOOK)).toBeNull();
    expect(settled.holds(drafted(1).url)).toBe(true);
    expect(settled.branchFor(HANDBOOK, BRANCH)).toBe(`${BRANCH}-2`);

    const next = settled.drafted(drafted(2, `${BRANCH}-2`), false);

    expect(next.all.map((each) => [each.number, each.state])).toEqual([
      [1, 'merged'],
      [2, 'open'],
    ]);
    expect(next.settled(drafted(1).url, false).all).toEqual(next.all);
  });

  it('marks one closing once its repository has nothing left, and takes nothing more into it', () => {
    const closing = MemoryPullRequests.none()
      .drafted(drafted(1), false)
      .emptied(HANDBOOK);

    expect(closing.closing.map((each) => each.number)).toEqual([1]);
    expect(closing.open).toEqual([]);
    expect(closing.in(HANDBOOK)?.state).toBe('closing');
    expect(() => closing.drafted(drafted(1), false)).toThrow(
      'drafted into a repository whose current pull request is closing or another',
    );
    expect(closing.settled(drafted(1).url, false).in(HANDBOOK)).toBeNull();
  });

  it('refuses a second current pull request in a repository, the same one twice, and two from one branch', () => {
    const open = MemoryPullRequests.none().drafted(drafted(1), false);

    expect(() => open.drafted(drafted(2, `${BRANCH}-2`), false)).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      MemoryPullRequests.of([
        { ...drafted(1), state: 'merged', held: false },
        { ...drafted(1), state: 'open', held: false },
      ]),
    ).toThrow(InconsistentStateError);
    expect(() =>
      MemoryPullRequests.of([
        { ...drafted(1), state: 'merged', held: false },
        { ...drafted(2), state: 'open', held: false },
      ]),
    ).toThrow(InconsistentStateError);
  });

  it('keeps one current pull request per repository, apart in each', () => {
    const both = MemoryPullRequests.none()
      .drafted(drafted(1), false)
      .drafted(drafted(7, BRANCH, API), false);

    expect(both.current.map((each) => each.repository.value)).toEqual([
      'acme/handbook',
      'acme/api',
    ]);
  });
});
