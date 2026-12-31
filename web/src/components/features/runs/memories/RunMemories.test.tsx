import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RunMemories } from '@/components/features/runs/memories/RunMemories';
import type { Memory, ProposedMemory, RunMemoriesData } from '@/lib/memory';
import { WithRunSidePanel } from '@/test/WithRunSidePanel';

const refetch = vi.fn();
const memoriesState = {
  data: undefined as unknown,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  refetch,
};

vi.mock('@/hooks/api/useRunMemories', () => ({
  useRunMemories: () => memoriesState,
}));

const memory = (over: Partial<Memory>): Memory => ({
  revisionId: 'revision_1',
  setId: 'set_team',
  key: 'branch-names',
  body: 'Name branches after the ticket.',
  content: 'Name branches after the ticket.\n',
  scope: 'team',
  repository: null,
  paths: [],
  file: {
    repository: 'acme/handbook',
    path: 'memory/core/branch-names.md',
  },
  writable: true,
  stoodFrom: '2026-09-27T10:00:00.000Z',
  stoodUntil: null,
  runs: 1,
  ...over,
});

const proposal = (over: Partial<ProposedMemory>): ProposedMemory => ({
  id: 'memory_p',
  body: 'The worker test hangs without Redis.',
  state: 'proposed',
  scope: 'line',
  repository: null,
  paths: [],
  forgets: null,
  draft: {
    key: 'delivery/worker-needs-redis',
    folder: null,
    file: null,
    text: 'The worker test hangs without Redis.\n',
    hcl: '',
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

const MEMORIES: RunMemoriesData = {
  briefed: [
    memory({
      revisionId: 'revision_b',
      key: 'briefed-one',
      body: 'Briefed one.',
      file: { repository: 'acme/handbook', path: 'memory/core/briefed.md' },
    }),
  ],
  omitted: [
    memory({ revisionId: 'revision_c', key: 'cut-one', body: 'Cut one.' }),
  ],
  recalled: [
    memory({
      revisionId: 'revision_w',
      key: 'read-only-one',
      body: 'Read-only one.',
      writable: false,
    }),
    memory({
      revisionId: 'revision_r',
      key: 'recalled-one',
      body: 'Recalled one.',
      stoodUntil: '2026-09-27T11:00:00.000Z',
    }),
  ],
  proposed: [
    proposal({}),
    proposal({
      id: 'memory_k',
      body: 'Merged one.',
      state: 'merged',
      pullRequest: {
        url: 'https://github.com/acme/handbook/pull/7',
        state: 'merged',
        held: false,
      },
    }),
  ],
  reviewItemId: 'request_1',
};

const showing = () =>
  render(
    <MemoryRouter>
      <WithRunSidePanel>
        <RunMemories slug="acme" teamId="team_1" runId="run_1" />
      </WithRunSidePanel>
    </MemoryRouter>,
  );

const opened = async () => {
  showing();
  await userEvent.click(screen.getByRole('button', { name: 'Memories' }));
};

beforeEach(() => {
  memoriesState.data = undefined;
  memoriesState.isPending = false;
  memoriesState.errorUpdateCount = 0;
});

describe('RunMemories', () => {
  it('sums up the run memories when pointed at', async () => {
    memoriesState.data = MEMORIES;

    showing();
    await userEvent.hover(screen.getByRole('button', { name: 'Memories' }));

    const shown = (await screen.findAllByRole('term')).map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ]);
    expect(shown).toEqual([
      ['Supplied', '3'],
      ['Proposed', '2'],
    ]);
  });

  it('opens the run memories in a side panel, not in place', async () => {
    memoriesState.data = MEMORIES;

    showing();
    const summary = screen.getByRole('button', { name: 'Memories' });
    expect(summary).not.toHaveAttribute('aria-expanded');
    expect(screen.queryByRole('complementary')).toBeNull();

    await userEvent.click(summary);

    expect(summary).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(screen.getByRole('complementary')).getByRole('region', {
        name: 'Supplied to the agent',
      }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Close the run’s memories' }),
    );

    expect(summary).toHaveAttribute('aria-pressed', 'false');
  });

  it('lists what the agent was supplied, without saying how it came by it, and what the run proposed, leaving out what the cap omitted', async () => {
    memoriesState.data = MEMORIES;

    await opened();

    const supplied = screen.getByRole('region', {
      name: 'Supplied to the agent',
    });
    expect(within(supplied).queryByText('Recalled')).toBeNull();
    expect(within(supplied).getByText('Briefed one.')).toBeInTheDocument();
    expect(within(supplied).getByText('Recalled one.')).toBeInTheDocument();
    expect(screen.queryByText('Cut one.')).toBeNull();
    expect(
      within(
        screen.getByRole('region', { name: 'Proposed by this run' }),
      ).getByRole('link', { name: 'Waiting for you' }),
    ).toHaveAttribute('href', '/w/acme/inbox/request_1');
    expect(screen.getByRole('link', { name: 'briefed-one' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/memory?memory=briefed-one',
    );
    expect(
      screen.getByRole('link', {
        name: 'Pull request 7 in acme/handbook, merged',
      }),
    ).toBeInTheDocument();
  });

  it('links a standing memory to the deletion of its file on GitHub, never one that no longer stands, cannot be written or is still proposed', async () => {
    memoriesState.data = MEMORIES;

    await opened();

    const wrong = screen.getAllByRole('link', {
      name: 'Delete memory on GitHub',
    });
    expect(wrong).toHaveLength(1);
    expect(wrong[0]).toHaveAttribute(
      'href',
      'https://github.com/acme/handbook/delete/HEAD/memory/core/briefed.md',
    );
  });

  it('can be opened while the run memories are still loading', async () => {
    memoriesState.isPending = true;

    await opened();

    expect(
      screen.getByRole('status', { name: 'Loading run memories' }),
    ).toBeInTheDocument();
  });

  it('stays out of the way when the cap omitted all the run had', () => {
    memoriesState.data = {
      briefed: [],
      omitted: [memory({ revisionId: 'revision_c' })],
      recalled: [],
      proposed: [],
    };

    showing();

    expect(screen.queryByRole('button', { name: 'Memories' })).toBeNull();
  });

  it('stays out of the way when the run has no memories', () => {
    memoriesState.data = {
      briefed: [],
      omitted: [],
      recalled: [],
      proposed: [],
    };

    showing();

    expect(screen.queryByRole('button', { name: 'Memories' })).toBeNull();
  });

  it('offers to try again when the run memories cannot be read', async () => {
    memoriesState.errorUpdateCount = 1;

    await opened();

    expect(screen.getByRole('button', { name: /try again/i })).toBeVisible();
  });
});
