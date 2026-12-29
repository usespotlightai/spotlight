import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskReply } from '@/components/features/runs/TaskReply';
import type { InboxWrite } from '@/lib/inbox-writes';
import type { Run } from '@/lib/run';
import type { MessageInFlight } from '@/lib/run-notes';
import { partial } from '@/test/partial';

const inFlight = vi.fn<() => MessageInFlight[]>();
const kept = vi.fn<() => InboxWrite[]>();

vi.mock('@/hooks/api/useSendMessage', () => ({
  useMessagesInFlight: () => inFlight(),
}));
vi.mock('@/hooks/useInboxWrites', () => ({ useInboxWrites: () => kept() }));
vi.mock('@/components/features/runs/RunComposer', () => ({
  RunComposer: ({ onSent }: { onSent: () => void }) => (
    <button type="button" onClick={onSent}>
      Reply
    </button>
  ),
}));

const reply = (updatedAt: string) => (
  <TaskReply
    slug="acme"
    teamId="team_1"
    taskId="task_1"
    run={partial<Run>({ id: 'run_1', updatedAt })}
  />
);

const FIRST = '2026-12-29T10:00:00.000Z';
const LATER = '2026-12-29T10:00:05.000Z';
const composer = () => screen.queryByRole('button', { name: 'Reply' });

describe('TaskReply', () => {
  beforeEach(() => {
    inFlight.mockReturnValue([]);
    kept.mockReturnValue([]);
  });

  it('takes no second reply while the first is on its way, whatever the clock says', () => {
    const { rerender } = render(reply(FIRST));

    inFlight.mockReturnValue([
      partial<MessageInFlight>({ runId: 'run_1', sentAt: 0 }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));

    expect(screen.getByText('Sending your reply…')).toBeInTheDocument();
    expect(composer()).not.toBeInTheDocument();

    rerender(reply(LATER));

    expect(composer()).toBeInTheDocument();
  });

  it('offers the reply again when it fails', () => {
    const { rerender } = render(reply(FIRST));

    inFlight.mockReturnValue([partial<MessageInFlight>({ runId: 'run_1' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    inFlight.mockReturnValue([]);
    rerender(reply(FIRST));

    expect(composer()).toBeInTheDocument();
  });

  it('knows a reply that is kept until the browser is online', () => {
    kept.mockReturnValue([
      partial<InboxWrite>({ kind: 'run-message', runId: 'run_1' }),
    ]);
    render(reply(FIRST));

    expect(composer()).not.toBeInTheDocument();
  });
});
