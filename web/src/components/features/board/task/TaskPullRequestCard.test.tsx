import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskPullRequestCard } from '@/components/features/board/task/TaskPullRequestCard';
import type { TaskPullRequest } from '@/lib/pull-request-state';

const URL = 'https://github.com/acme/api/pull/770';

const MERGED: TaskPullRequest = {
  url: URL,
  state: 'merged',
  title: 'feat: suspend workspace members',
  author: 'octocat',
  authorImage: 'https://github.com/octocat.png?size=64',
  additions: 3813,
  deletions: 64786,
  changedFiles: 105,
  updatedAt: '2026-11-21T16:00:00.000Z',
  checks: null,
};

const UNSEEN: TaskPullRequest = {
  url: URL,
  state: null,
  title: null,
  author: null,
  authorImage: null,
  additions: null,
  deletions: null,
  changedFiles: null,
  updatedAt: null,
  checks: null,
};

describe('TaskPullRequestCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-22T12:00:00.000Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the title, repository, author, age, size and state', () => {
    render(<TaskPullRequestCard pullRequest={MERGED} />);

    expect(
      screen.getByText('feat: suspend workspace members'),
    ).toBeInTheDocument();
    expect(screen.getByText('acme/api #770')).toBeInTheDocument();
    expect(screen.getByText('octocat')).toBeInTheDocument();
    expect(screen.getByText('20h ago')).toBeInTheDocument();
    expect(screen.getByText('+3813')).toBeInTheDocument();
    expect(screen.getByText('−64786')).toBeInTheDocument();
    expect(screen.getByText('105 files')).toBeInTheDocument();
    expect(screen.getByText('Merged')).toBeInTheDocument();
  });

  it('shows only the repository and number while GitHub has told nothing', () => {
    const { container } = render(<TaskPullRequestCard pullRequest={UNSEEN} />);

    expect(container).toHaveTextContent(/^acme\/api #770$/);
  });

  it('names the checks that fail on the head of an open pull request', () => {
    render(
      <TaskPullRequestCard
        pullRequest={{
          ...MERGED,
          state: 'open',
          checks: { state: 'failing', failed: ['api / test', 'api / lint'] },
        }}
      />,
    );

    expect(
      screen.getByText('Checks failing: api / test, api / lint'),
    ).toBeInTheDocument();
  });

  it('says the checks pass or still run, and says nothing while GitHub reports none', () => {
    const { rerender } = render(
      <TaskPullRequestCard
        pullRequest={{ ...MERGED, checks: { state: 'pending', failed: [] } }}
      />,
    );

    expect(screen.getByText('Checks pending')).toBeInTheDocument();

    rerender(
      <TaskPullRequestCard
        pullRequest={{ ...MERGED, checks: { state: 'none', failed: [] } }}
      />,
    );

    expect(screen.queryByText(/^Checks/)).not.toBeInTheDocument();
  });

  it('says file for a single changed file', () => {
    render(
      <TaskPullRequestCard pullRequest={{ ...MERGED, changedFiles: 1 }} />,
    );

    expect(screen.getByText('1 file')).toBeInTheDocument();
  });
});
