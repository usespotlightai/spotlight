import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { TaskActivity } from '@/components/features/runs/TaskActivity';
import type { ClosableTask } from '@/hooks/useClosableTask';
import type { TaskMoveResponseDto } from '@/lib/api';
import type { InboxItemView, Note } from '@/lib/inbox';
import type { Run } from '@/lib/run';
import type { MessageInFlight } from '@/lib/run-notes';
import type { TaskProposal } from '@/lib/task-proposal';
import { partial } from '@/test/partial';

const runs = vi.fn<() => Run[]>();
const moves = vi.fn<() => TaskMoveResponseDto[]>(() => []);
const agentNotes = vi.fn<() => Note[]>(() => []);
const proposals = vi.fn<() => TaskProposal[]>(() => []);

const inboxItem = vi.fn<() => InboxItemView | undefined>(() => undefined);
const closable = vi.fn<() => ClosableTask | null>(() => null);

vi.mock('@/hooks/api/useInbox', () => ({
  useInboxItem: () => ({ data: inboxItem() }),
}));

vi.mock('@/hooks/useClosableTask', () => ({
  useClosableTask: () => closable(),
}));

vi.mock('@/hooks/api/useCloseTask', () => ({
  useCloseTask: () => ({ mutate: () => {}, isPending: false }),
}));

vi.mock('@/components/shared/form/MarkdownEditor', () => ({
  MarkdownEditor: ({
    initialValue,
    ariaLabel,
  }: {
    initialValue: string;
    ariaLabel: string;
  }) => <div aria-label={ariaLabel}>{initialValue}</div>,
}));

vi.mock('@/hooks/api/useTaskRuns', () => ({
  useTaskRuns: () => ({ data: runs() }),
}));

vi.mock('@/hooks/api/useAgentNotes', () => ({
  useAgentNotes: () => ({ data: agentNotes() }),
}));
vi.mock('@/hooks/api/useTaskMoves', () => ({
  useTaskMoves: () => ({ data: moves() }),
}));

vi.mock('@/hooks/api/useTaskProposals', () => ({
  useTaskProposals: () => ({ data: proposals() }),
}));

vi.mock('@/hooks/api/useAcceptTaskProposal', () => ({
  useAcceptTaskProposal: () => ({
    mutateAsync: () => Promise.resolve(),
    isPending: false,
  }),
}));

vi.mock('@/hooks/api/useDismissTaskProposal', () => ({
  useDismissTaskProposal: () => ({
    mutateAsync: async () => {},
    isPending: false,
  }),
}));

vi.mock('@/hooks/api/useRestoreTaskProposal', () => ({
  useRestoreTaskProposal: () => ({ mutate: () => {}, isPending: false }),
}));

const inFlight = vi.fn<() => MessageInFlight[]>(() => []);

vi.mock('@/hooks/api/useSendMessage', () => ({
  useMessagesInFlight: () => inFlight(),
}));

vi.mock('@/hooks/api/useStopRun', () => ({
  useStopRun: () => ({ mutate: () => {} }),
  useStopInFlight: () => false,
}));

const run = (
  review: Run['review'],
  waitingForYou: boolean,
  startedAt = new Date().toISOString(),
) =>
  partial<Run>({
    id: 'run_1',
    driver: 'line',
    state: 'completed',
    progress: null,
    attempt: 1,
    exitCode: 0,
    startedAt,
    updatedAt: new Date().toISOString(),
    harness: 'claude-code',
    image: null,
    station: null,
    review,
    waitingForYou,
  });

const proposed = (
  number: number,
  title: string,
  over: Partial<TaskProposal['proposal']> = {},
): TaskProposal => ({
  number,
  runId: 'run_1',
  proposedAt: new Date(Date.now() + number * 1000).toISOString(),
  attachments: [],
  proposal: {
    lineId: 'line_1',
    lineName: 'Delivery',
    stationId: 'station_1',
    stationName: 'Implementation',
    stationColor: null,
    stationPosition: 2,
    stationCount: 5,
    title,
    description: null,
    state: 'open',
    taskId: null,
    blockedBy: [],
    blockedByTasks: [],
    replacedBy: null,
    dismissedBecause: null,
    ...over,
  },
});

const PENDING = { state: 'pending', conversationId: 'task_1:3' } as const;

const asked = (over: Partial<Note> = {}) =>
  partial<Note>({
    position: 3,
    runId: 'run_1',
    voice: 'station',
    tagged: [],
    station: 'Review',
    body: 'One risk: the cache never expires.',
    suggestsClosing: false,
    ...over,
  });

const itemWith = (notes: Note[]) =>
  partial<InboxItemView>({ resolved: false, notes });

vi.mock('@/components/features/runs/RunComposer', () => ({
  RunComposer: ({ runId }: { runId: string }) => (
    <div role="textbox" aria-label={`Answer ${runId}`} />
  ),
}));

const shown = (
  task: Pick<
    ComponentProps<typeof TaskActivity>,
    'yourMessage' | 'assignee'
  > = {},
) =>
  render(
    <MemoryRouter>
      <TaskActivity
        slug="acme"
        teamId="team_1"
        taskId="task_1"
        hold={null}
        {...task}
      />
    </MemoryRouter>,
  );

describe('TaskActivity', () => {
  it('says a question waits for you when the answer is yours', () => {
    runs.mockReturnValue([run(PENDING, true)]);
    shown();

    expect(
      screen.getByRole('link', { name: /Waiting for you/ }),
    ).toHaveAttribute('href', expect.stringContaining('/w/acme/inbox/'));
  });

  it('leaves out a question that waits for someone else', () => {
    runs.mockReturnValue([run(PENDING, false)]);
    shown();

    expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument();
  });

  it('takes the answer below the question', () => {
    runs.mockReturnValue([{ ...run(PENDING, true), yourMessage: 'answer' }]);
    shown({ yourMessage: 'answer' });

    expect(
      screen.getByRole('textbox', { name: 'Answer run_1' }),
    ).toBeInTheDocument();
  });

  it('takes no second answer while the first is on its way', () => {
    runs.mockReturnValue([{ ...run(PENDING, true), yourMessage: 'answer' }]);
    inFlight.mockReturnValueOnce([
      partial<MessageInFlight>({ runId: 'run_1', sentAt: Date.now() + 1000 }),
    ]);
    shown({ yourMessage: 'answer' });

    expect(screen.getByText('Sending your reply…')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it.each([
    ['Ana Test', 'Waiting for Ana Test to reply.'],
    [undefined, 'Waiting for the team to reply.'],
  ])('says that it waits for someone else: %s', (assignee, words) => {
    runs.mockReturnValue([
      { ...run(PENDING, false), yourMessage: 'awaits-another' },
    ]);
    shown({ yourMessage: 'awaits-another', assignee });

    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows an answered question to everyone', () => {
    runs.mockReturnValue([
      run({ state: 'answered', conversationId: 'task_1:3' }, false),
    ]);
    shown();

    expect(screen.getByText('Answered')).toBeInTheDocument();
  });

  it('says the task moved on where nobody answered the question', () => {
    runs.mockReturnValue([
      run({ state: 'moved-on', conversationId: 'task_1:3' }, false),
    ]);
    shown();

    expect(screen.getByText('Moved on without an answer')).toBeInTheDocument();
    expect(screen.queryByText('Answered')).not.toBeInTheDocument();
  });

  it('shows why the line moved a task that no run took up', () => {
    runs.mockReturnValue([run(null, false)]);
    moves.mockReturnValue([
      {
        position: 4,
        at: new Date(Date.now() + 1000).toISOString(),
        station: 'Backlog',
        by: 'line',
        person: null,
        why: 'The pull request was closed without being merged.',
      },
    ]);
    shown();

    const rows = screen.getAllByRole('listitem');

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Moved to Backlog');
    expect(rows[0]).toHaveTextContent(
      'The pull request was closed without being merged.',
    );
  });

  it('shows a move under the run that started at the same instant, as the move came first', () => {
    const at = new Date().toISOString();
    runs.mockReturnValue([run(null, false, at)]);
    moves.mockReturnValue([
      {
        position: 2,
        at,
        station: 'Implementation',
        by: 'line',
        person: null,
        why: 'The pull request was reopened.',
      },
    ]);
    shown();

    const rows = screen.getAllByRole('listitem');

    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent('Moved to Implementation');
  });

  it('names the person who moved a task that has no runs', () => {
    runs.mockReturnValue([]);
    moves.mockReturnValue([
      {
        position: 1,
        at: new Date().toISOString(),
        station: 'Implementation',
        by: 'person',
        person: { id: 'user_1', name: 'Ada Lovelace', image: null },
        why: 'Rebase it.',
      },
    ]);
    shown();

    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(
      screen.getByText('Moved to Implementation by Ada Lovelace'),
    ).toBeInTheDocument();
    expect(screen.getByText('Rebase it.')).toBeInTheDocument();
  });

  it('shows each task a run proposed above the run, newest first, with what it waits for', () => {
    runs.mockReturnValue([
      run(null, false, new Date(Date.now() - 1000).toISOString()),
    ]);
    moves.mockReturnValue([]);
    proposals.mockReturnValue([
      proposed(1, 'Back off on a 503', {
        blockedByTasks: [{ taskId: 'task_1', title: 'Send Retry-After' }],
      }),
      proposed(2, 'Document Retry-After', { blockedBy: [1] }),
    ]);
    shown();

    const rows = screen.getAllByRole('listitem');
    const cards = rows.slice(0, 2);

    expect(rows).toHaveLength(3);
    expect(
      within(cards[0]).getByText('Document Retry-After'),
    ).toBeInTheDocument();
    expect(within(cards[0]).getByText('Back off on a 503')).toBeInTheDocument();
    expect(within(cards[1]).getByText('Send Retry-After')).toBeInTheDocument();
    expect(
      within(cards[1]).getByRole('button', { name: 'Create task' }),
    ).toBeInTheDocument();
  });

  it('names the proposal that replaced another', () => {
    runs.mockReturnValue([]);
    moves.mockReturnValue([]);
    proposals.mockReturnValue([
      proposed(1, 'x', { state: 'replaced', replacedBy: 2 }),
      proposed(2, 'Encrypt webhook secrets at rest'),
    ]);
    shown();

    expect(
      screen.getByText('Replaced by “Encrypt webhook secrets at rest”'),
    ).toBeInTheDocument();
  });

  it('shows the note the run left for you', () => {
    runs.mockReturnValue([run(PENDING, true)]);
    inboxItem.mockReturnValue(itemWith([asked()]));
    closable.mockReturnValue(null);
    shown();

    expect(screen.getByLabelText('Message from Review')).toHaveTextContent(
      'One risk: the cache never expires.',
    );
    expect(screen.queryByText('Close the task?')).not.toBeInTheDocument();
  });

  it('offers to close the task where the run suggests it', () => {
    runs.mockReturnValue([run(PENDING, true)]);
    inboxItem.mockReturnValue(itemWith([asked({ suggestsClosing: true })]));
    closable.mockReturnValue(
      partial<ClosableTask>({
        line: partial<ClosableTask['line']>({ id: 'line_1' }),
        task: partial<ClosableTask['task']>({ id: 'task_1', revision: 1 }),
        completed: partial<ClosableTask['completed']>({
          id: 'station_done',
          name: 'Done',
        }),
      }),
    );
    shown();

    expect(screen.getByText('Close the task?')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Close the task' }),
    ).toBeInTheDocument();
  });

  it('leaves out the suggestion where a later note came after the run asked', () => {
    runs.mockReturnValue([run(PENDING, true)]);
    inboxItem.mockReturnValue(
      itemWith([
        asked({ position: 3, suggestsClosing: true }),
        asked({ position: 4, runId: 'run_2', body: 'Later.' }),
      ]),
    );
    closable.mockReturnValue(
      partial<ClosableTask>({
        line: partial<ClosableTask['line']>({ id: 'line_1' }),
        task: partial<ClosableTask['task']>({ id: 'task_1', revision: 1 }),
        completed: partial<ClosableTask['completed']>({
          id: 'station_done',
          name: 'Done',
        }),
      }),
    );
    shown();

    expect(screen.getByLabelText('Message from Review')).toHaveTextContent(
      'One risk: the cache never expires.',
    );
    expect(screen.queryByText('Close the task?')).not.toBeInTheDocument();
  });

  it('leaves out the note of a question that waits for someone else', () => {
    runs.mockReturnValue([run(PENDING, false)]);
    inboxItem.mockReturnValue(itemWith([asked()]));
    shown();

    expect(
      screen.queryByLabelText('Message from Review'),
    ).not.toBeInTheDocument();
  });

  it('shows what a person wrote to an agent', () => {
    runs.mockReturnValue([]);
    agentNotes.mockReturnValueOnce([
      partial<Note>({
        position: 1,
        form: 'agent-talk',
        kind: 'message',
        voice: 'person',
        tagged: [],
        author: { id: 'user_maya', name: 'Maya Chen', image: null },
        agent: null,
        body: '@Juno do you know the table?',
        attachments: [],
        at: '2026-12-27T09:00:00.000Z',
      }),
    ]);
    shown();

    expect(screen.getByLabelText('Maya Chen’s message')).toHaveTextContent(
      '@Juno do you know the table?',
    );
  });
});
