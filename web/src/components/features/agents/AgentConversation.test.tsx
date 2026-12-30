import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { AgentConversation } from '@/components/features/agents/AgentConversation';
import type { RunJournals } from '@/hooks/api/useRunJournals';
import type { ChatMessageResponseDto } from '@/lib/api';
import type { Chat } from '@/lib/chat';
import type { JournalledRun, RunJournal } from '@/lib/inbox';
import type { TeamAgent } from '@/lib/team-agent';
import { partial } from '@/test/partial';

vi.mock('@/hooks/useJournalSight', () => ({
  useJournalSight: () => () => undefined,
}));

vi.mock('@/hooks/api/useHold', () => ({
  useResumeLine: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/useAgentNeedsRunner', () => ({
  useAgentNeedsRunner: () => '',
}));

const juno: TeamAgent = {
  id: 'juno',
  name: 'Juno',
  role: '',
  look: { shape: 'flower', color: 'amber' },
  mood: 'idle',
  doing: null,
};

const chat = (over: Partial<Chat> = {}) =>
  partial<Chat>({
    id: 'chat_1',
    title: 'Plan the retries',
    scope: 'private',
    agentId: 'juno',
    harness: 'claude-code',
    model: null,
    effort: null,
    repositories: [],
    createdAt: '2026-08-29T09:00:00.000Z',
    updatedAt: '2026-08-29T09:00:00.000Z',
    progress: null,
    runId: 'run_2',
    targetStation: null,
    messages: [
      partial<ChatMessageResponseDto>({
        position: 0,
        kind: 'message',
        body: 'Help me plan the retries.',
        at: '2026-08-29T09:00:00.000Z',
        author: { id: 'user_1', name: 'Leon', image: null },
        runId: 'run_1',
        takenUpBy: 'run_1',
        attachments: [],
        traces: [],
        proposal: null,
      }),
    ],
    ...over,
  });

const run = (over: Partial<JournalledRun>): JournalledRun => ({
  runId: 'run_1',
  createdAt: '2026-08-29T09:00:01.000Z',
  stepCount: 4,
  messageCount: 1,
  ...over,
});

const journalOf = (runId: string, count: number) =>
  partial<RunJournal>({
    runId,
    attempt: 1,
    steps: Array.from({ length: count }, (_, at) => ({
      kind: 'tool',
      text: `src/file-${at}.ts`,
      status: 'completed',
      tool: 'read',
      detail: null,
      ms: 10,
      startedAt: `2026-08-29T09:00:0${at + 2}.000Z`,
      locations: [],
      input: null,
      output: null,
      change: null,
    })),
  });

const thread = (
  journals: RunJournal[],
  runs: JournalledRun[],
  over: Partial<Chat> = {},
) => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <AgentConversation
        slug="acme"
        teamId="team_1"
        agent={juno}
        chat={chat(over)}
        journal={partial<RunJournals>({
          data: journals,
          isFetching: false,
          isPending: false,
          errorUpdateCount: 0,
          someLost: false,
          demand: { runs, want: () => {} },
        })}
        artifacts={[]}
        footer={null}
      />
    </MemoryRouter>
  </QueryClientProvider>
);

const openedPullRequest = (state: 'held' | 'line'): Partial<Chat> => ({
  scope: 'private',
  messages: [
    ...chat().messages,
    partial<ChatMessageResponseDto>({
      position: 1,
      kind: 'message',
      body: 'Show video icons',
      at: '2026-08-29T09:01:00.000Z',
      author: null,
      runId: 'run_1',
      takenUpBy: null,
      attachments: [],
      traces: [],
      proposal: null,
      pullRequest: {
        taskId: 'task_1',
        url: 'https://github.com/acme/web/pull/7',
        state,
        lineName: 'Default',
        stationName: 'Code review',
        stationColor: '#edc12b',
        stationPosition: 3,
        stationCount: 5,
      },
    }),
  ],
});

describe('AgentConversation', () => {
  it('reserves a loading row for a run whose journal has not loaded', () => {
    render(thread([], [run({})]));

    const toggle = screen.getByRole('button', { name: 'Loading 4 steps' });

    expect(toggle).toBeDisabled();
    expect(toggle.parentElement).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(/Worked/)).not.toBeInTheDocument();
  });

  it('replaces the loading row with the steps when the journal arrives', () => {
    const { rerender } = render(thread([], [run({})]));

    rerender(thread([journalOf('run_1', 4)], [run({})]));

    expect(
      screen.queryByRole('button', { name: /Loading/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Worked 4 steps' }),
    ).toBeEnabled();
  });

  it('reserves no row for a run without steps', () => {
    render(thread([], [run({ stepCount: 0, messageCount: 0 })]));

    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
  });

  it('reserves no row for the run that is still working', () => {
    render(
      thread([], [run({ runId: 'run_2', stepCount: 1 })], {
        progress: 'in-progress',
      }),
    );

    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
  });

  it('docks a pull request on hold for the chat above the text bar', () => {
    render(thread([], [], openedPullRequest('held')));
    const tray = screen.getByRole('region', { name: 'Show video icons' });

    expect(
      within(tray).getByRole('button', { name: 'Send to line' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', {
        name: 'Waiting for you Show video icons',
      }),
    ).toBeInTheDocument();
  });

  it('keeps a pull request handed to the line in the thread', () => {
    render(thread([], [], openedPullRequest('line')));

    expect(screen.getByText('Sent to line')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Show video icons' }),
    ).not.toBeInTheDocument();
  });

  it('says a run failed, and why, after its work', () => {
    render(
      thread([journalOf('run_1', 1)], [run({ stepCount: 1 })], {
        messages: [
          ...chat().messages,
          partial<ChatMessageResponseDto>({
            position: 1,
            kind: 'failed',
            body: "Internal error: You've hit your weekly limit",
            at: '2026-08-29T09:01:00.000Z',
            author: null,
            runId: 'run_1',
            takenUpBy: null,
            attachments: [],
            traces: [],
            proposal: null,
            pullRequest: null,
          }),
        ],
      }),
    );

    const worked = screen.getByRole('button', { name: 'Worked 1 step' });
    const failed = screen.getByText('Run failed');

    expect(
      worked.compareDocumentPosition(failed) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText("Internal error: You've hit your weekly limit"),
    ).toBeVisible();
  });
});
