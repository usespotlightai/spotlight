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
vi.mock('@/hooks/useMentions', () => ({
  useMentions: () => agents.map((name) => ({ kind: 'agent', id: name, name })),
}));
vi.mock('@/hooks/useInboxWrites', () => ({ useInboxWrites: () => kept() }));
vi.mock('@/components/features/runs/RunComposer', () => ({
  RunComposer: ({
    heldBecause,
    onSent,
  }: {
    heldBecause: () => string | null;
    onSent: (body: string) => void;
  }) => (
    <button
      type="button"
      disabled={heldBecause() !== null}
      onClick={() => onSent(written)}
    >
      Reply
    </button>
  ),
}));

let written = 'Call it events.';
let agents = ['Juno'];

const onItsWay = (body: string) =>
  partial<MessageInFlight>({ runId: 'run_1', body, sentAt: 0 });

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
const composer = () => screen.getByRole('button', { name: 'Reply' });

describe('TaskReply', () => {
  beforeEach(() => {
    inFlight.mockReturnValue([]);
    kept.mockReturnValue([]);
    written = 'Call it events.';
    agents = ['Juno'];
  });

  it('takes no second reply while the first is on its way, whatever the clock says', () => {
    const { rerender } = render(reply(FIRST));

    inFlight.mockReturnValue([onItsWay(written)]);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));

    expect(screen.getByText('Sending your reply…')).toBeInTheDocument();
    expect(composer()).toBeDisabled();

    rerender(reply(LATER));

    expect(composer()).toBeEnabled();
  });

  it('offers the reply again when it fails', () => {
    const { rerender } = render(reply(FIRST));

    inFlight.mockReturnValue([onItsWay(written)]);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    inFlight.mockReturnValue([]);
    rerender(reply(FIRST));

    expect(composer()).toBeEnabled();
  });

  it('knows a reply that is kept until the browser is online', () => {
    kept.mockReturnValue([
      partial<InboxWrite>({
        kind: 'run-message',
        runId: 'run_1',
        body: written,
      }),
    ]);
    render(reply(FIRST));

    expect(composer()).toBeDisabled();
  });

  it('still takes the answer after a message that only tags an agent', () => {
    written = '@Juno which name fits?';
    render(reply(FIRST));

    inFlight.mockReturnValue([onItsWay(written)]);
    fireEvent.click(composer());

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(composer()).toBeEnabled();
  });

  it('holds an answer that names an agent only in code', () => {
    written = 'Use `@Juno` as the name.';
    render(reply(FIRST));

    inFlight.mockReturnValue([onItsWay(written)]);
    fireEvent.click(composer());

    expect(composer()).toBeDisabled();
  });

  it('takes the answer again once it knows the new agent that a message tagged', () => {
    written = '@Milo which name fits?';
    const { rerender } = render(reply(FIRST));

    inFlight.mockReturnValue([onItsWay(written)]);
    fireEvent.click(composer());
    expect(composer()).toBeDisabled();

    agents = ['Juno', 'Milo'];
    rerender(reply(FIRST));

    expect(composer()).toBeEnabled();
  });
});
