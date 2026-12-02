import { describe, expect, it } from 'vitest';

import {
  checksFail,
  checksNameOf,
  pullRequestStateAt,
  type TaskPullRequest,
} from '@/lib/pull-request-state';

const pullRequest = (url: string, state: TaskPullRequest['state']) =>
  ({
    url,
    state,
    title: 'feat: suspend workspace members',
    author: 'octocat',
    authorImage: null,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    updatedAt: '2026-11-21T16:00:00.000Z',
    checks: null,
  }) satisfies TaskPullRequest;

const API = 'https://github.com/acme/api/pull/770';
const DOCS = 'https://github.com/acme/docs/pull/3';

describe('pullRequestStateAt', () => {
  it('finds the state of the pull request at the URL', () => {
    expect(
      pullRequestStateAt(
        [pullRequest(API, 'open'), pullRequest(DOCS, 'merged')],
        DOCS,
      ),
    ).toBe('merged');
  });

  it('has no state for a URL with no pull request', () => {
    expect(pullRequestStateAt([pullRequest(API, 'open')], DOCS)).toBeNull();
  });

  it('has no state while GitHub reports none', () => {
    expect(pullRequestStateAt([pullRequest(DOCS, null)], DOCS)).toBeNull();
  });
});

describe('the checks on the head of a pull request', () => {
  it('names each state, and nothing while GitHub reports no check', () => {
    expect(checksNameOf({ state: 'failing', failed: [] })).toBe(
      'Checks failing',
    );
    expect(checksNameOf({ state: 'passing', failed: [] })).toBe(
      'Checks passing',
    );
    expect(checksNameOf({ state: 'none', failed: [] })).toBeNull();
    expect(checksNameOf(null)).toBeNull();
  });

  it('fail only while the head is failing', () => {
    expect(
      checksFail({
        ...pullRequest(API, 'open'),
        checks: { state: 'failing', failed: ['api / test'] },
      }),
    ).toBe(true);
    expect(checksFail(pullRequest(API, 'open'))).toBe(false);
  });
});
