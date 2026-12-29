import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChangeStacks } from '@/lib/change-stack';
import { TaskChangeStack } from '@/routes/TaskChangeStack';
import { INVITATIONS } from '@/test/fixtures/change-stack';
import {
  CHECKOUT,
  CHECKOUT_FAILED,
  CHECKOUT_GENERATING,
  CHECKOUT_REDRAFTED,
  CHECKOUT_REPLACED,
} from '@/test/fixtures/change-stack-cases';

const stacks = vi.fn<(...args: unknown[]) => unknown>();
const stacksFailing = vi.fn<() => boolean>();
const stacksCached = vi.fn<() => boolean>();

vi.mock('@/hooks/api/useTaskChangeStacks', () => ({
  useTaskChangeStacks: () => ({
    data: stacks(),
    isPending: stacks() === undefined,
    errorUpdateCount: stacksFailing() ? 1 : 0,
    error: stacksFailing() ? { statusCode: 404 } : undefined,
    isFetching: stacksCached(),
    isFetchedAfterMount: !stacksCached(),
    refetch: vi.fn(),
  }),
}));

vi.mock('@/hooks/api/useTaskReview', () => ({
  reviewKeys: { forTask: () => ['review'] },
  useTaskReview: () => ({ data: undefined }),
}));

vi.mock('@/hooks/api/useTasks', () => ({
  useTask: () => ({
    data: { id: 'task_1', title: 'Invite people to a team', stationId: null },
    isPending: false,
    errorUpdateCount: 0,
  }),
}));

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({ data: [], isPending: false, errorUpdateCount: 0 }),
}));

vi.mock('@/hooks/api/useTaskDecisions', () => ({
  taskDecisionKeys: { forTask: () => ['decisions'] },
  useTaskDecisions: () => ({ data: undefined }),
}));

vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => ({ data: undefined }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
  }),
}));

vi.mock('@/routes/PublicChangeStack', () => ({
  PublicChangeStack: () => <p>The public view</p>,
}));

vi.mock('@/components/shared/PatchCodeDiff', () => ({
  PatchCodeDiff: ({ patch }: { patch: string }) => <pre>{patch}</pre>,
}));

const client = new QueryClient();

function Address() {
  return <output>{useLocation().search}</output>;
}

const page = (search = '') => (
  <QueryClientProvider client={client}>
    <MemoryRouter
      initialEntries={[`/w/acme/team/team_1/tasks/task_1/changes${search}`]}
    >
      <Address />
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/tasks/:taskId/changes"
          element={<TaskChangeStack />}
        />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);

const renderAt = () => render(page());

const serving = (value: ChangeStacks | undefined) =>
  stacks.mockReturnValue(value);

beforeEach(() => {
  stacks.mockReset();
  stacksFailing.mockReturnValue(false);
  stacksCached.mockReturnValue(false);
});

describe('TaskChangeStack', () => {
  it('links the trail back to the task', () => {
    serving({ stacks: [INVITATIONS] });
    renderAt();

    expect(
      screen.getByRole('link', { name: 'Invite people to a team' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/tasks/task_1');
  });

  it('says who pushed the changes a stack shows', () => {
    serving({
      stacks: [
        {
          ...INVITATIONS,
          runId: null,
          push: {
            head: '9f2c4e1a7b3d5f60812c4d9e7a1b3c5d7e9f1a2b',
            pushedBy: 'maya-chen',
          },
        },
      ],
    });
    renderAt();

    expect(screen.getByText('Pushed by maya-chen')).toHaveAttribute(
      'title',
      'Commit 9f2c4e1',
    );
  });

  it('shows the public view when the team-scoped read finds nothing, since the stack may be public', () => {
    serving(undefined);
    stacksFailing.mockReturnValue(true);
    renderAt();

    expect(screen.getByText('The public view')).toBeInTheDocument();
  });

  it('sends a person back to the task when there is no stack', () => {
    serving({ stacks: [] });
    renderAt();

    expect(
      screen.getByRole('link', { name: 'Back to the task' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/tasks/task_1');
  });

  it('keeps the review a person is writing while a newer change is prepared', async () => {
    serving({ stacks: [INVITATIONS] });
    const { rerender } = render(page());

    await userEvent.click(
      screen.getByRole('button', { name: /Finish review/ }),
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Review summary' }),
      'Good',
    );

    serving({
      stacks: [
        { ...INVITATIONS, id: 'stack_newer', state: 'generating', cohorts: [] },
        INVITATIONS,
      ],
    });
    rerender(page());

    expect(screen.getByRole('textbox', { name: 'Review summary' })).toHaveValue(
      'Good',
    );
    expect(
      screen.getByText(
        'A newer change is here. This review covers the one you opened it on.',
      ),
    ).toBeInTheDocument();
  });
});

const reading = (name: string) =>
  screen.getByRole('heading', { level: 2, name });

const address = () =>
  new URLSearchParams(
    screen.getAllByRole('status').find((each) => each.tagName === 'OUTPUT')
      ?.textContent ?? '',
  );

describe('while a person reads the fourth layer', () => {
  const AT_REFUND = '?layer=c1.l4';

  const replacedBy = (...next: ChangeStacks[]) => {
    serving({ stacks: [CHECKOUT] });
    const shown = render(page(AT_REFUND));

    return {
      arrive: () => {
        const following = next.shift();
        serving(following);
        shown.rerender(page(AT_REFUND));
      },
    };
  };

  it('keeps the layer while the change stack of a newer change is generated', () => {
    const { arrive } = replacedBy({ stacks: [CHECKOUT_GENERATING] });
    arrive();

    expect(reading('Refund a payment')).toBeInTheDocument();
    expect(
      screen.getByText('A newer change is here.').parentElement,
    ).toHaveTextContent(
      'A newer change is here. Its change stack is being generated.',
    );
    expect(
      screen.queryByRole('button', { name: 'Show it' }),
    ).not.toBeInTheDocument();
  });

  it('opens the same layer of the newer stack, which has another id there', async () => {
    const { arrive } = replacedBy(
      { stacks: [CHECKOUT_GENERATING] },
      { stacks: [CHECKOUT_REPLACED] },
    );
    arrive();
    arrive();

    expect(
      screen.queryByRole('article', { name: 'src/checkout/refund.ts' }),
    ).toBeInTheDocument();
    expect(address().get('layer')).toBe('c1.l4');

    await userEvent.click(screen.getByRole('button', { name: 'Show it' }));

    expect(reading('Refund a payment')).toBeInTheDocument();
    expect(address().get('layer')).toBe('c1.l5');
    expect(screen.queryByText('A newer change is here.')).toBeNull();
  });

  it('keeps an answer and a file comment that are not sent yet', async () => {
    const { arrive } = replacedBy({ stacks: [CHECKOUT_REPLACED] });
    const answer = () =>
      screen.getByRole('textbox', { name: 'Answer “Who can start a refund?”' });
    const comment = () =>
      screen.getByRole('textbox', { name: 'Reply to the summary' });

    await userEvent.type(answer(), 'Only the owner');
    await userEvent.click(screen.getByRole('button', { name: 'Reply…' }));
    await userEvent.type(comment(), 'Name the limit');
    arrive();

    expect(answer()).toHaveValue('Only the owner');
    expect(comment()).toHaveValue('Name the limit');

    await userEvent.click(screen.getByRole('button', { name: 'Show it' }));

    expect(answer()).toHaveValue('Only the owner');
    expect(comment()).toHaveValue('Name the limit');
  });

  it('follows the layer when the same stack is redrafted', async () => {
    const { arrive } = replacedBy({ stacks: [CHECKOUT_REDRAFTED] });
    const answer = () =>
      screen.getByRole('textbox', { name: 'Answer “Who can start a refund?”' });

    await userEvent.type(answer(), 'Only the owner');
    arrive();

    expect(reading('Refund a payment')).toBeInTheDocument();
    expect(answer()).toHaveValue('Only the owner');
    expect(address().get('layer')).toBe('c1.l3');
    expect(screen.queryByText('A newer change is here.')).toBeNull();
  });
});

describe('the place on the page', () => {
  it('keeps a comment that is not sent while the person looks at another layer', async () => {
    serving({ stacks: [CHECKOUT] });
    render(page('?layer=c1.l4'));

    await userEvent.click(screen.getByRole('button', { name: 'Reply…' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Reply to the summary' }),
      'Name the limit',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Report the day' }),
    );
    expect(reading('Report the day')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Refund a payment' }),
    );

    expect(
      screen.getByRole('textbox', { name: 'Reply to the summary' }),
    ).toHaveValue('Name the limit');
  });

  it('opens on the first layer when the address names a layer that is gone', () => {
    serving({ stacks: [CHECKOUT] });
    render(page('?layer=c9.l9'));

    expect(reading('Count the cart')).toBeInTheDocument();
  });

  it('shows the newest stack at once when the page opened on what an earlier visit left', () => {
    stacksCached.mockReturnValue(true);
    serving({ stacks: [CHECKOUT] });
    const { rerender } = render(page());

    stacksCached.mockReturnValue(false);
    serving({ stacks: [CHECKOUT_REPLACED] });
    rerender(page());

    expect(screen.queryByText('A newer change is here.')).toBeNull();
    expect(
      screen.getByRole('button', { name: /^1Read the address/ }),
    ).toBeInTheDocument();
  });

  it('stays in the repository on screen when a change to it moves it in the list', () => {
    const worker = { ...INVITATIONS, repository: 'worker' };
    serving({ stacks: [CHECKOUT, worker] });
    const { rerender } = render(page());

    serving({ stacks: [worker, CHECKOUT_GENERATING] });
    rerender(page());

    expect(reading('Count the cart')).toBeInTheDocument();
  });

  it('still leads to the other repositories when the change stack of one failed', async () => {
    const worker = { ...INVITATIONS, repository: 'worker' };
    serving({ stacks: [CHECKOUT_FAILED, worker] });
    renderAt();
    expect(screen.getByText(/too large/)).toBeInTheDocument();

    await userEvent.click(screen.getAllByRole('button', { name: 'worker' })[0]);

    expect(screen.queryByText(/too large/)).toBeNull();
  });
});
