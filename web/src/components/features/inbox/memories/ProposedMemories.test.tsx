import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProposedMemories } from '@/components/features/inbox/memories/ProposedMemories';
import type { MemoryDraftFailureResponseDto } from '@/lib/api';
import type { ProposedMemory } from '@/lib/memory';
import { SettledPartContext } from '@/lib/settled-part';

const refetch = vi.fn();
const reviewState = {
  data: undefined as unknown,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  refetch,
};
const accept = { mutate: vi.fn(), isPending: false };
const reject = { mutate: vi.fn(), isPending: false };

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [{ id: 'claude-code', name: 'Claude Code' }] }),
}));
vi.mock('@/hooks/api/useMemoryReview', () => ({
  useMemoryReview: () => reviewState,
}));
vi.mock('@/hooks/api/useAcceptMemory', () => ({
  useAcceptMemory: () => accept,
}));
vi.mock('@/hooks/api/useRejectMemory', () => ({
  useRejectMemory: () => reject,
}));

const memory = (over: Partial<ProposedMemory>): ProposedMemory => ({
  id: 'memory_1',
  body: 'Name branches after the ticket.',
  state: 'proposed',
  scope: 'team',
  repository: null,
  paths: [],
  forgets: null,
  draft: {
    key: 'branch-names',
    folder: { repository: 'acme/handbook', path: 'memory/core' },
    file: 'branch-names.md',
    text: 'Name branches after the ticket.\n',
    hcl: 'resource "spotlight_memories" "core" {}\n',
    writable: true,
  },
  pullRequest: null,
  acceptedBy: null,
  closedBy: null,
  settledAt: null,
  ending: null,
  harness: null,
  steps: [],
  notes: [],
  restsOn: 'run',
  replaces: null,
  alike: [],
  ...over,
});

const ADA = { id: 'user_1', name: 'Ada', image: null };

const PULL_REQUEST = {
  url: 'https://github.com/acme/handbook/pull/88',
  state: 'open',
  held: false,
} as const;

const ABOUT = {
  slug: 'acme',
  teamId: 'team_1',
  taskId: 'task_1',
  runId: 'run_1',
};

const RUN_TITLE = 'Add retries to the billing webhook';

const showing = (
  memories: ProposedMemory[],
  failures: MemoryDraftFailureResponseDto[] = [],
  mayDecide = true,
) => {
  reviewState.data = {
    taskId: 'task_1',
    runId: 'run_1',
    memories,
    failures,
    mayDecide,
  };
  return render(<ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />, {
    wrapper: MemoryRouter,
  });
};

beforeEach(() => {
  accept.mutate.mockReset();
  reject.mutate.mockReset();
  reviewState.isPending = false;
  reviewState.errorUpdateCount = 0;
});

describe('ProposedMemories', () => {
  it('shows which memory a forget ends and why', () => {
    showing([
      memory({
        forgets: {
          key: 'delivery/retries',
          reason: 'The code no longer does this.',
        },
      }),
    ]);

    expect(
      screen.getByRole('heading', { name: 'Forget delivery/retries?' }),
    ).toBeVisible();
    expect(screen.getByText('The code no longer does this.')).toBeVisible();
  });

  it.each([
    ['Dismiss memory 1', {}],
    ['Remember memory 1', {}],
    ['Forget memory 1', { forgets: { key: 'retries', reason: 'Gone.' } }],
    ['Dismiss memory 1', { state: 'opened' }],
  ] as const)(
    'tells a person who is not on the team why they cannot decide: %s (%j)',
    (name, over) => {
      showing([memory(over)], [], false);

      expect(
        screen.getByRole('button', {
          name,
          description:
            /Only members of the team and workspace admins can decide on its memories\.$/,
        }),
      ).toBeDisabled();
    },
  );

  it('lets them decide where an older server does not say whether they may', () => {
    reviewState.data = {
      taskId: 'task_1',
      runId: 'run_1',
      memories: [memory({})],
      failures: [],
    };
    render(<ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />, {
      wrapper: MemoryRouter,
    });

    expect(
      screen.getByRole('button', { name: 'Remember memory 1' }),
    ).toBeEnabled();
  });

  it('still lets a person who is not on the team copy a memory Spotlight cannot write', () => {
    const { draft } = memory({});

    showing(
      [memory({ state: 'accepted', draft: { ...draft, writable: false } })],
      [],
      false,
    );

    expect(
      screen.getByRole('button', { name: 'Copy file for memory 1' }),
    ).toBeEnabled();
  });

  it('shows the pull request that writes a memory, and still takes a dismissal', () => {
    showing([
      memory({ state: 'opened', pullRequest: PULL_REQUEST, acceptedBy: ADA }),
    ]);

    expect(
      screen.getByRole('link', {
        name: 'Pull request 88 in acme/handbook, open',
      }),
    ).toHaveAttribute('href', PULL_REQUEST.url);
    expect(
      screen.getByRole('button', { name: 'Dismiss memory 1' }),
    ).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Copy file for/ })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Remember memory 1' }),
    ).toBeNull();
  });

  it('says which repository Spotlight could not write to, and why', () => {
    showing(
      [memory({})],
      [
        {
          repository: 'acme/api',
          reason: 'Repository was archived so is read-only',
          at: '2026-12-10T09:00:00.000Z',
        },
      ],
    );

    expect(
      screen.getByText(
        'Couldn’t write to acme/api. Reason: Repository was archived so is read-only. Spotlight retries hourly.',
      ),
    ).toBeVisible();
  });

  it('names a pull request a person pushed to, which Spotlight no longer changes', () => {
    showing([
      memory({
        state: 'opened',
        pullRequest: { ...PULL_REQUEST, held: true },
      }),
    ]);

    expect(
      screen.getByRole('link', {
        name: 'Pull request 88 in acme/handbook, open, changed by a person',
      }),
    ).toHaveAttribute('data-held', 'true');
  });

  it('offers nothing to copy before a person accepts it, even where Spotlight cannot write it', () => {
    showing([memory({ draft: { ...memory({}).draft, writable: false } })]);

    expect(screen.queryByRole('button', { name: /^Copy file for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /as HCL$/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Remember memory 1' }),
    ).toBeEnabled();
  });

  it('offers the file and its Terraform to copy once accepted where Spotlight cannot write it, and still takes a dismissal', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    showing([
      memory({
        state: 'accepted',
        acceptedBy: ADA,
        draft: { ...memory({}).draft, writable: false },
      }),
    ]);

    expect(
      screen.getByText(
        'Ada chose to remember it. Spotlight can’t write to the memory folder. Copy this memory into your configuration.',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Dismiss memory 1' }),
    ).toBeEnabled();

    expect(
      screen.getByText('memory/core/branch-names.md', { exact: false }),
    ).toBeVisible();

    await userEvent.click(
      screen.getByRole('button', { name: 'Copy file for memory 1' }),
    );
    expect(writeText).toHaveBeenCalledWith('Name branches after the ticket.\n');

    await userEvent.click(
      screen.getByRole('button', { name: 'Copy memory 1 as HCL' }),
    );
    expect(writeText).toHaveBeenCalledWith(
      'resource "spotlight_memories" "core" {}\n',
    );
  });

  it('says a memory was not decided once its inbox item was resolved, and still takes a decision', () => {
    reviewState.data = {
      taskId: 'task_1',
      runId: 'run_1',
      memories: [memory({ id: 'one', body: 'One.' })],
      failures: [],
    };
    render(
      <SettledPartContext value>
        <ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />
      </SettledPartContext>,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText('Not decided')).toBeInTheDocument();
    expect(screen.queryByText('Remember this?')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Dismiss memory 1' }),
    ).toBeEnabled();
  });

  it('lists every memory the run proposed', () => {
    showing([
      memory({ id: 'one', body: 'One.' }),
      memory({ id: 'two', body: 'Two.' }),
      memory({ id: 'three', body: 'Three.' }),
    ]);

    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('asks for each memory to be decided on its own, never several at once', () => {
    showing([
      memory({ id: 'one', body: 'One.' }),
      memory({ id: 'two', body: 'Two.' }),
    ]);

    expect(screen.getAllByRole('button', { name: /^Dismiss/ })).toHaveLength(2);
  });

  it('links its source to the run that proposed it, in place of the notes and steps', () => {
    showing([
      memory({
        id: 'one',
        harness: 'claude-code',
        notes: [
          {
            position: 1,
            by: 'person',
            author: { id: 'user_2', name: 'Maya Chen', image: null },
            text: 'Drain webhooks first.',
          },
        ],
        steps: [{ index: 4, kind: 'remember', text: 'Keep the drain order.' }],
      }),
    ]);

    expect(screen.getByRole('link', { name: RUN_TITLE })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/runs/run_1',
    );
    expect(screen.queryByText('Drain webhooks first.')).not.toBeInTheDocument();
    expect(screen.queryByText('Keep the drain order.')).not.toBeInTheDocument();
  });

  it('lays out what it is, its key, where it applies and the files it is about', () => {
    showing([
      memory({
        id: 'one',
        body: 'Retry 410s never.',
        scope: 'station',
        repository: 'acme/worker',
        paths: ['src/retries/deliver.ts'],
      }),
    ]);

    const [card] = screen.getAllByRole('listitem');
    const within_ = within(card);
    expect(within_.getByText('Retry 410s never.')).toBeVisible();
    expect(within_.getByText('branch-names')).toBeVisible();
    expect(within_.getByText('this station')).toBeVisible();
    expect(within_.getByText('src/retries/deliver.ts')).toBeVisible();
    expect(within_.getByText('acme/worker')).toBeVisible();
  });

  it('leaves out files where a memory is about none', () => {
    showing([memory({ id: 'one' })]);

    const [card] = screen.getAllByRole('listitem');
    expect(card.querySelector('p')).toHaveTextContent(
      /^Save branch-names for the whole team based on /,
    );
  });

  it('remembers a memory', async () => {
    showing([memory({ id: 'one', body: 'One.' })]);

    await userEvent.click(
      screen.getByRole('button', { name: 'Remember memory 1' }),
    );

    expect(accept.mutate).toHaveBeenCalledWith({ ...ABOUT, memoryId: 'one' });
  });

  it('forgets a memory by its own button', async () => {
    showing([
      memory({
        id: 'one',
        forgets: { key: 'delivery/retries', reason: 'It changed.' },
      }),
    ]);

    await userEvent.click(
      screen.getByRole('button', { name: 'Forget memory 1' }),
    );

    expect(accept.mutate).toHaveBeenCalledWith({ ...ABOUT, memoryId: 'one' });
    expect(
      screen.queryByRole('button', { name: 'Remember memory 1' }),
    ).toBeNull();
  });

  it('says an accepted memory is being written into the pull request, and still takes a dismissal', () => {
    showing([memory({ id: 'one', state: 'accepted', acceptedBy: ADA })]);

    expect(screen.getByRole('heading', { name: 'Remembering' })).toBeVisible();
    expect(
      screen.getByText(
        'Ada chose to remember it. Adding this change to the memory pull request.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Remember memory 1' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /^Copy file for/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Dismiss memory 1' }),
    ).toBeEnabled();
  });

  it('says why Spotlight could not write a remembered memory, in place of saying it is writing it', () => {
    showing(
      [memory({ id: 'one', state: 'accepted', acceptedBy: ADA })],
      [
        {
          repository: 'acme/handbook',
          reason: 'Repository was archived so is read-only',
          at: '2026-12-10T09:00:00.000Z',
        },
      ],
    );

    const [card] = screen.getAllByRole('listitem');
    expect(
      within(card).getByText(
        'Ada chose to remember it. Couldn’t write to acme/handbook. Reason: Repository was archived so is read-only. Spotlight retries hourly.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/is writing it/)).toBeNull();
  });

  it('says who chose to forget a memory', () => {
    showing([
      memory({
        id: 'one',
        state: 'accepted',
        acceptedBy: ADA,
        forgets: { key: 'delivery/retries', reason: 'It changed.' },
      }),
    ]);

    expect(
      screen.getByText(
        'Ada chose to forget it. Adding this change to the memory pull request.',
      ),
    ).toBeVisible();
  });

  it('keeps focus on the card when a memory Spotlight cannot write is remembered, so its copy buttons are next', async () => {
    const view = showing([
      memory({ id: 'one', draft: { ...memory({}).draft, writable: false } }),
    ]);
    const remember = screen.getByRole('button', { name: 'Remember memory 1' });
    remember.focus();

    await userEvent.click(remember);
    reviewState.data = {
      taskId: 'task_1',
      runId: 'run_1',
      memories: [
        memory({
          id: 'one',
          state: 'accepted',
          acceptedBy: ADA,
          draft: { ...memory({}).draft, writable: false },
        }),
      ],
      failures: [],
    };
    view.rerender(<ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />);

    expect(document.activeElement?.getAttribute('data-slot')).not.toBe(
      'proposed-memory',
    );
  });

  it('dismisses a memory', async () => {
    showing([memory({ id: 'one', body: 'One.' })]);

    expect(
      screen.getByRole('heading', { name: 'Remember this?' }),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss memory 1' }),
    );

    expect(reject.mutate).toHaveBeenCalledWith({ ...ABOUT, memoryId: 'one' });
  });

  it('folds a dismissed memory into one line that can be shown again', async () => {
    showing([
      memory({
        id: 'one',
        body: 'Size disks at 200 GB.',
        state: 'closed',
        closedBy: { id: 'user_2', name: 'Maya Chen', image: null },
      }),
    ]);

    const show = screen.getByRole('button', { name: 'Show memory 1' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    expect(
      document.querySelector('[data-slot="mention"]')?.closest('[inert]'),
    ).not.toBeNull();

    await userEvent.click(show);

    expect(
      screen.getByRole('button', { name: 'Hide memory 1' }),
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('says a merged memory was remembered, and keeps its buttons there but disabled', () => {
    showing([
      memory({
        id: 'one',
        state: 'merged',
        pullRequest: { ...PULL_REQUEST, state: 'merged' },
      }),
    ]);

    const [card] = screen.getAllByRole('listitem');
    expect(
      within(card).getByRole('heading', { name: 'Remembered' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Dismiss memory 1' }),
    ).toBeDisabled();
  });

  it('shows nothing in the thread when the run proposed nothing', () => {
    const { container } = showing([]);

    expect(container).toBeEmptyDOMElement();
  });

  it('keeps its place while the memories load', () => {
    reviewState.data = undefined;
    reviewState.isPending = true;
    render(<ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />, {
      wrapper: MemoryRouter,
    });

    expect(
      screen.getByRole('status', {
        name: 'Loading proposed memories',
      }),
    ).toBeInTheDocument();
  });

  it('opens on the memories, and collapses them into one line that says what waits', async () => {
    reviewState.data = {
      taskId: 'task_1',
      runId: 'run_1',
      memories: [
        memory({ id: 'one', harness: 'claude-code' }),
        memory({ id: 'two', state: 'merged' }),
      ],
    };
    render(<ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />, {
      wrapper: MemoryRouter,
    });

    const line = screen.getByRole('button', {
      name: 'Claude Code proposed 2 memories, 1 to review',
    });
    expect(line).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(line);

    expect(line).toHaveAttribute('aria-expanded', 'false');
  });

  it('offers to try again when the memories could not be loaded', async () => {
    reviewState.data = undefined;
    reviewState.errorUpdateCount = 1;
    render(<ProposedMemories {...ABOUT} runTitle={RUN_TITLE} />, {
      wrapper: MemoryRouter,
    });

    await userEvent.click(screen.getByRole('button', { name: /Try again/ }));

    expect(refetch).toHaveBeenCalled();
  });
});
