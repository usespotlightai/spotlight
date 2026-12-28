import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatProposal } from '@/components/features/agent/ChatProposal';
import { ProposalWaits } from '@/hooks/useProposalWaits';
import type { Attachment } from '@/lib/attachment';
import type { Proposal } from '@/lib/chat';
import { toast } from '@/lib/toast';

type Settled = { onSuccess?: () => void; onError?: () => void };

const created = vi.fn<(input: unknown) => Promise<void>>();
let settled: Settled = {};
const dismissed = vi.fn();
const restored = vi.fn();

vi.mock('@/hooks/api/useAcceptProposal', () => ({
  useAcceptProposal: () => ({ mutateAsync: created, isPending: false }),
}));
vi.mock('@/hooks/api/useDismissProposal', () => ({
  useDismissProposal: () => ({ mutateAsync: dismissed, isPending: false }),
}));
vi.mock('@/hooks/api/useRestoreProposal', () => ({
  useRestoreProposal: () => ({ mutate: restored, isPending: false }),
}));

const OPEN: Proposal = {
  lineId: 'line_1',
  lineName: 'Default',
  stationId: 'station_1',
  stationName: 'Backlog',
  stationColor: '#a3a8b0',
  stationPosition: 0,
  stationCount: 4,
  title: 'Back off exponentially',
  description: null,
  state: 'open',
  taskId: null,
  blockedBy: [],
  blockedByTasks: [],
  replacedBy: null,
  dismissedBecause: null,
};

const MOCKUP: Attachment = {
  id: 'att_1',
  name: 'mockup.png',
  contentType: 'image/png',
  size: 2048,
};

let waits = new ProposalWaits();

const proposing = (
  proposal: Proposal,
  attachments: readonly Attachment[] = [],
  blockerTitles: readonly string[] = [],
  replacement: string | null = null,
) => (
  <MemoryRouter initialEntries={['/w/acme/agent']}>
    <Routes>
      <Route
        path="/w/:slug/agent"
        element={
          <ChatProposal
            slug="acme"
            teamId="team_1"
            chatId="chat_1"
            position={3}
            proposal={proposal}
            blockerTitles={blockerTitles}
            replacement={replacement}
            attachments={attachments}
            waits={waits}
          />
        }
      />
    </Routes>
  </MemoryRouter>
);

const showing = (proposal: Proposal = OPEN) => render(proposing(proposal));

const accepting = async () => {
  const shown = showing();

  await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
  shown.rerender(proposing({ ...OPEN, state: 'accepted' }));
  await act(async () => settled.onSuccess?.());

  return shown;
};

beforeEach(() => {
  waits = new ProposalWaits();
  created.mockReset();
  settled = {};
  created.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        settled = {
          onSuccess: () => resolve(),
          onError: () => reject(new Error('Refused')),
        };
      }),
  );
  dismissed.mockReset();
  dismissed.mockResolvedValue(undefined);
  restored.mockReset();
  vi.restoreAllMocks();
});

describe('ChatProposal', () => {
  it('says what the task is and where it would start', () => {
    showing();

    expect(screen.getByText('Back off exponentially')).toBeInTheDocument();
    expect(screen.getByText('Backlog')).toHaveAttribute('data-slot', 'mention');
    expect(screen.getByText('Default')).toHaveAttribute('data-slot', 'mention');
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          /^Back off exponentially starts at Backlog in Default\b/.test(
            element.textContent,
          ),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Create this task?')).toBeInTheDocument();
  });

  it('shows the files the task will be given', () => {
    render(proposing(OPEN, [MOCKUP]));

    expect(
      screen.getByRole('button', { name: 'View mockup.png' }),
    ).toBeInTheDocument();
  });

  it('names the proposals the task waits for', () => {
    render(proposing({ ...OPEN, blockedBy: [1] }, [], ['Web 1/4']));

    expect(screen.getByText('Web 1/4')).toHaveAttribute('data-slot', 'mention');
    expect(screen.getByText(/, after\s*\.$/)).toBeInTheDocument();
  });

  it('shows no files where the proposal has none', () => {
    showing();

    expect(
      screen.queryByRole('button', { name: /^View / }),
    ).not.toBeInTheDocument();
  });

  it('creates the proposed task on request', async () => {
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));

    expect(created).toHaveBeenCalledWith({
      teamId: 'team_1',
      chatId: 'chat_1',
      position: 3,
    });
  });

  it('turns the proposal down on request', async () => {
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss Back off exponentially' }),
    );

    expect(dismissed).toHaveBeenCalledWith({
      teamId: 'team_1',
      chatId: 'chat_1',
      position: 3,
      because: '',
    });
  });

  it('takes a reason with it, and keeps the proposal when the person cancels', async () => {
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(dismissed).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.type(
      screen.getByRole('textbox', {
        name: 'Reason for dismissing Back off exponentially',
      }),
      'Too risky{Enter}',
    );

    expect(dismissed).toHaveBeenCalledWith(
      expect.objectContaining({ because: 'Too risky' }),
    );
  });

  const dismissingWith = async (reason: string) => {
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.type(
      screen.getByRole('textbox', {
        name: 'Reason for dismissing Back off exponentially',
      }),
      `${reason}{Enter}`,
    );
  };

  it('keeps the reason when the dismissal fails, also where the card went away meanwhile', async () => {
    dismissed.mockRejectedValue(new Error('Refused'));
    const docked = showing();

    await dismissingWith('Too risky');
    docked.unmount();
    showing();

    expect(
      screen.getByRole('textbox', {
        name: 'Reason for dismissing Back off exponentially',
      }),
    ).toHaveValue('Too risky');
  });

  it('asks anew once a dismissed proposal is open again, whoever restored it', async () => {
    const shown = showing();

    await dismissingWith('Too risky');
    shown.rerender(proposing({ ...OPEN, state: 'dismissed' }));
    shown.rerender(proposing(OPEN));

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('shows why it was dismissed, until it is open again', () => {
    const reasoned = { ...OPEN, dismissedBecause: 'Too risky' };
    const shown = showing({ ...reasoned, state: 'dismissed' });

    expect(screen.getByText('Reason: Too risky')).toBeInTheDocument();

    shown.rerender(proposing(reasoned));

    expect(screen.queryByText('Reason: Too risky')).not.toBeInTheDocument();
  });

  it('links to the task once it is created, offering nothing more to do', () => {
    render(
      proposing(
        {
          ...OPEN,
          description: 'Retry after 1s, 2s, 4s.',
          state: 'created',
          taskId: 'task_1',
        },
        [MOCKUP],
      ),
    );

    expect(screen.getByText('Task created')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Back off exponentially' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/tasks/task_1');
    expect(
      screen.queryByRole('button', { name: 'Create task' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Details')).not.toBeInTheDocument();
    expect(screen.queryByText('Files')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open task' }),
    ).not.toBeInTheDocument();
  });

  it('says the task is being created while it is, offering nothing more to do', () => {
    showing({ ...OPEN, state: 'accepted' });

    expect(screen.getByText('Creating task…')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create task' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss' }),
    ).not.toBeInTheDocument();
  });

  it('says the proposal was dismissed, offering nothing more to do', () => {
    showing({ ...OPEN, state: 'dismissed' });

    expect(screen.getByText('Dismissed')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create task' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss' }),
    ).not.toBeInTheDocument();
  });

  it('restores a dismissed proposal on request', async () => {
    showing({ ...OPEN, state: 'dismissed' });

    await userEvent.click(
      screen.getByRole('button', { name: 'Restore Back off exponentially' }),
    );

    expect(restored).toHaveBeenCalledWith({
      teamId: 'team_1',
      chatId: 'chat_1',
      position: 3,
    });
  });

  it('says a newer proposal replaced this one, folded like a dismissed one', () => {
    showing({ ...OPEN, state: 'replaced' });

    expect(
      screen.getByText('Replaced by a newer proposal'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Show the proposal' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByRole('button', { name: 'Restore Back off exponentially' }),
    ).toBeEnabled();
  });

  it('names the proposal that replaced this one, folded with its own title muted', () => {
    render(
      proposing(
        { ...OPEN, state: 'replaced', replacedBy: 9 },
        [],
        [],
        'Back off with jitter',
      ),
    );

    expect(
      screen.getByText('Replaced by “Back off with jitter”'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Back off exponentially', { selector: '.font-normal' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Show the proposal' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('moves focus to the restore button once the proposal is dismissed', async () => {
    const shown = showing();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.keyboard('{Enter}');
    shown.rerender(proposing({ ...OPEN, state: 'dismissed' }));

    expect(
      screen.getByRole('button', { name: 'Restore Back off exponentially' }),
    ).toHaveFocus();
  });

  it('moves focus to Create task once the proposal is restored', async () => {
    const shown = showing({ ...OPEN, state: 'dismissed' });

    await userEvent.click(
      screen.getByRole('button', { name: 'Restore Back off exponentially' }),
    );
    shown.rerender(proposing(OPEN));

    expect(screen.getByRole('button', { name: 'Create task' })).toHaveFocus();
  });

  it('says only once that the task is being created', () => {
    showing({ ...OPEN, state: 'accepted' });

    expect(screen.getAllByText(/Creating task…/)).toHaveLength(1);
  });

  it('offers no restore while the proposal is open', () => {
    showing();

    expect(
      screen.queryByRole('button', { name: 'Restore Back off exponentially' }),
    ).not.toBeInTheDocument();
  });

  it('cannot create a task at a station that is gone', () => {
    showing({ ...OPEN, lineName: null, stationName: null });

    expect(
      screen.getByText(/at a station that was deleted/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled();
  });

  it('confirms the task once it is created, with a way to open it', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = await accepting();

    expect(add).not.toHaveBeenCalled();

    shown.rerender(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));

    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'success',
        title: 'Task created',
        description: 'Back off exponentially',
        actionProps: expect.objectContaining({
          children: 'Open task',
        }) as unknown,
      }),
    );
  });

  it('says so when the task could not be created', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = await accepting();

    shown.rerender(proposing(OPEN));

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        title: 'Couldn’t create task',
      }),
    );
  });

  it('says so when the task could not be created, though the accepted step was never seen', async () => {
    const add = vi.spyOn(toast, 'add');
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await act(async () => settled.onSuccess?.());

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        title: 'Couldn’t create task',
      }),
    );
  });

  it('stops waiting once a newer proposal replaced this one', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = await accepting();

    shown.rerender(proposing({ ...OPEN, state: 'replaced' }));
    shown.rerender(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));

    expect(add).not.toHaveBeenCalled();
    expect(waits.waitOf(3)).toBeNull();
  });

  it('keeps waiting for the task after the card was shown again', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = await accepting();

    shown.unmount();
    render(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', title: 'Task created' }),
    );
  });

  it('says so when the task could not be created, though the card was away when the accept came back', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = showing();

    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    shown.unmount();
    await act(async () => settled.onSuccess?.());
    render(proposing(OPEN));

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        title: 'Couldn’t create task',
      }),
    );
  });

  it('stays quiet about tasks someone else created', () => {
    const add = vi.spyOn(toast, 'add');
    const shown = showing({ ...OPEN, state: 'accepted' });

    shown.rerender(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));

    expect(add).not.toHaveBeenCalled();
  });

  it('confirms the task when the proposal update beats the accept response', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = showing();

    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    shown.rerender(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', title: 'Task created' }),
    );
  });

  it('waits for the task id before it confirms the task', async () => {
    const add = vi.spyOn(toast, 'add');
    const shown = await accepting();

    shown.rerender(proposing({ ...OPEN, state: 'created' }));
    expect(add).not.toHaveBeenCalled();

    shown.rerender(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', title: 'Task created' }),
    );
  });

  it('stays quiet when the accept request fails', async () => {
    created.mockRejectedValue(new Error('Refused'));
    const add = vi.spyOn(toast, 'add');
    const shown = showing();

    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    shown.rerender(proposing({ ...OPEN, state: 'created', taskId: 'task_1' }));

    expect(add).not.toHaveBeenCalled();
  });
});
