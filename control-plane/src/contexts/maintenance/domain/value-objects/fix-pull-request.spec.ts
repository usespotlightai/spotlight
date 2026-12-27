import {
  landedAgainAt,
  madeNoEarlierThan,
  mergedSince,
} from '@maintenance/domain/value-objects/fix-pull-request';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const at = (hours: number): Date =>
  new Date(Date.UTC(2026, 10, 1) + hours * 60 * 60_000);
const urlOf = (number: number): PullRequestUrl =>
  PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`);
// Each pull request with when it merged: null while it is open, and 'some time' when nothing says when.
const taskWith = (
  merges: Readonly<Record<number, Date | 'some time' | null>>,
) => ({
  id: TaskId.of('task_fix'),
  pullRequests: Object.entries(merges).map(([number, merged]) => ({
    url: urlOf(Number(number)),
    merged: merged !== null,
    closed: merged !== null,
    mergedAt: merged === 'some time' ? null : merged,
  })),
});
const known = { madeAt: at(2), fix: urlOf(1) };
const forgotten = { madeAt: null, fix: urlOf(1) };

describe('what a task merged after a revert', () => {
  it('is known by the time of the revert, also while another pull request is open', () => {
    const task = taskWith({ 1: at(1), 2: at(3), 3: at(5), 4: null });

    expect(mergedSince(task, known)).toEqual({
      kind: 'merged',
      first: at(3),
      last: at(5),
    });
    expect(landedAgainAt(task, known)).toBeNull();
    expect(
      landedAgainAt(taskWith({ 1: at(1), 2: at(3), 3: at(5) }), known),
    ).toEqual(at(5));
  });

  it('is nothing when each other merge came before the revert, or in the same moment', () => {
    expect(mergedSince(taskWith({ 1: at(1), 2: at(2) }), known)).toEqual({
      kind: 'nothing',
    });
    expect(mergedSince(taskWith({ 1: at(1), 2: null }), known)).toEqual({
      kind: 'nothing',
    });
  });

  it('is not known once the time of the revert is forgotten, unless the others merged before the pull request it undid', () => {
    const notKnown = { kind: 'not-known' };
    const nothing = { kind: 'nothing' };
    const unnamed = { madeAt: null, fix: null };

    expect(mergedSince(taskWith({ 1: at(1), 2: at(3) }), forgotten)).toEqual(
      notKnown,
    );
    expect(mergedSince(taskWith({ 1: at(3), 2: at(1) }), forgotten)).toEqual(
      nothing,
    );
    expect(mergedSince(taskWith({ 1: at(1) }), forgotten)).toEqual(nothing);
    expect(
      mergedSince(taskWith({ 1: 'some time', 2: at(1) }), forgotten),
    ).toEqual(notKnown);
    expect(mergedSince(taskWith({ 1: at(1), 2: 'some time' }), known)).toEqual(
      notKnown,
    );
    expect(mergedSince(taskWith({ 1: at(1), 2: null }), unnamed)).toEqual(
      nothing,
    );
    expect(mergedSince(taskWith({ 1: at(1), 2: at(3) }), unnamed)).toEqual(
      notKnown,
    );
  });

  it('counts from the merge that the revert undid when nothing says when it was made', () => {
    const { pullRequests } = taskWith({ 1: at(1), 2: at(3) });

    expect(madeNoEarlierThan(known, pullRequests)).toEqual(at(2));
    expect(madeNoEarlierThan(forgotten, pullRequests)).toEqual(at(1));
    expect(
      madeNoEarlierThan({ madeAt: null, fix: null }, pullRequests),
    ).toBeNull();
  });
});
