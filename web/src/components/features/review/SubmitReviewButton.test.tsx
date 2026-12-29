import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SubmitReviewButton } from '@/components/features/review/SubmitReviewButton';
import { type CodeReview, threadsOf } from '@/lib/review';
import { ReviewContext } from '@/lib/review-context';
import { REVIEW } from '@/test/fixtures/change-stack';

const submitting = vi.fn();

vi.mock('@/hooks/api/useSubmitReview', () => ({
  useSubmitReview: () => ({
    mutate: submitting,
    isPending: false,
  }),
}));

const onPage = (
  review: CodeReview,
  {
    repository = null,
    changeStack = 'stack_1',
    ready = true,
    newer = false,
  }: {
    repository?: string | null;
    changeStack?: string;
    ready?: boolean;
    newer?: boolean;
  } = {},
) => (
  <ReviewContext
    value={{
      teamId: 'team_1',
      taskId: 'task_1',
      repository,
      changeStack,
      review,
      threads: threadsOf(review.comments),
      composing: null,
      composerAppears: true,
      compose: vi.fn(),
    }}
  >
    <SubmitReviewButton ready={ready} newer={newer} />
  </ReviewContext>
);

const renderWith = (review: CodeReview, repository: string | null = null) =>
  render(onPage(review, { repository }));

const NEWER =
  'A newer change is here. This review covers the one you opened it on.';

beforeEach(() => submitting.mockReset());

describe('SubmitReviewButton', () => {
  it('counts the drafts waiting to be submitted', () => {
    renderWith(REVIEW);

    expect(
      screen.getByRole('button', { name: /Finish review/ }),
    ).toHaveTextContent('1');
  });

  it('submits the drafts with a verdict and summary', async () => {
    renderWith(REVIEW);

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );
    expect(
      screen.getByText('Spotlight posts 1 comment to the pull request.'),
    ).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Review summary' }),
      'One thing on roles',
    );
    await userEvent.click(
      screen.getByRole('radio', { name: /Request changes/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Submit review' }),
    );

    expect(submitting).toHaveBeenCalledWith(
      {
        teamId: 'team_1',
        taskId: 'task_1',
        repository: null,
        changeStack: 'stack_1',
        verdict: 'request-changes',
        body: 'One thing on roles',
      },
      expect.anything(),
    );
  });

  it('submits the review for the repository on screen', async () => {
    renderWith(REVIEW, 'docs');

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Submit review' }),
    );

    expect(submitting).toHaveBeenCalledWith(
      expect.objectContaining({ repository: 'docs', verdict: 'comment' }),
      expect.anything(),
    );
  });

  it('says that an approval covers the change shown', async () => {
    renderWith(REVIEW);

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );

    expect(
      screen.getByRole('radio', {
        name: /^Approve\s*Covers the change shown here\. If the pull request is at another commit when Spotlight posts it, it becomes a comment\.$/,
      }),
    ).toBeInTheDocument();
  });

  it('covers the change it was opened on when a newer one replaces it, and says so', async () => {
    const { rerender } = render(onPage(REVIEW, { repository: 'docs' }));

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );
    await userEvent.click(screen.getByRole('radio', { name: /Approve/ }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Review summary' }),
      'Good',
    );
    expect(screen.queryByText(NEWER)).not.toBeInTheDocument();

    rerender(onPage(REVIEW, { repository: 'web', changeStack: 'stack_2' }));

    expect(screen.getByRole('status')).toHaveTextContent(NEWER);

    await userEvent.click(
      screen.getByRole('button', { name: 'Submit review' }),
    );

    expect(submitting).toHaveBeenCalledWith(
      expect.objectContaining({
        changeStack: 'stack_1',
        repository: 'docs',
        verdict: 'approve',
        body: 'Good',
      }),
      expect.anything(),
    );
  });

  it('says that a newer change is there while the page still shows the one read', async () => {
    render(onPage(REVIEW, { newer: true }));

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );

    expect(screen.getByRole('status')).toHaveTextContent(NEWER);
  });

  it('covers the newer change once it is opened again there, with the text kept', async () => {
    const { rerender } = render(onPage(REVIEW));
    const opens = () => screen.getByRole('button', { name: /Finish review/ });

    await userEvent.click(opens());
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Review summary' }),
      'Good',
    );
    rerender(onPage(REVIEW, { changeStack: 'stack_2' }));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(opens());

    expect(screen.queryByText(NEWER)).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Submit review' }),
    );

    expect(submitting).toHaveBeenCalledWith(
      expect.objectContaining({ changeStack: 'stack_2', body: 'Good' }),
      expect.anything(),
    );
  });

  it('is not there while the change on the page is not ready', () => {
    render(onPage(REVIEW, { ready: false }));

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says the review waits for the pull request where there is none', async () => {
    renderWith({
      ...REVIEW,
      landings: [{ repository: null, route: 'waiting', pullRequest: null }],
    });

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );

    expect(
      screen.getByText(
        'Spotlight will post 1 comment when the pull request opens.',
      ),
    ).toBeInTheDocument();
  });

  it('says the review names no repository where the task has several pull requests', async () => {
    renderWith({
      ...REVIEW,
      landings: [{ repository: null, route: 'ambiguous', pullRequest: null }],
    });

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );

    expect(
      screen.getByText(
        'This task has multiple pull requests. The review doesn’t specify a repository.',
      ),
    ).toBeInTheDocument();
  });

  it('will not submit a comment that says nothing', async () => {
    renderWith({ ...REVIEW, comments: [] });

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );

    expect(
      screen.getByRole('button', { name: 'Submit review' }),
    ).toBeDisabled();

    await userEvent.click(screen.getByRole('radio', { name: /Approve/ }));
    expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled();
  });
});
