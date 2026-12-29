import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RunComposer } from '@/components/features/runs/RunComposer';

type Sent = { body: string };
type Options = { onError: (error?: unknown) => void };

const send = vi.fn<(message: Sent, options: Options) => void>();
const restore = vi.fn();

vi.mock('@/hooks/api/useSendMessage', () => ({
  useSendMessage: () => ({ mutate: send, isPending: false }),
  useSendTaskMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/api/useStopRun', () => ({
  useStopRun: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/api/useTaskStation', () => ({ useTaskStation: () => ({}) }));
vi.mock('@/hooks/useMentions', () => ({ useMentions: () => [] }));
vi.mock('@/hooks/useSharedDraft', () => ({ useSharedDraft: () => null }));
vi.mock('@/components/features/stations/FixedAgent', () => ({
  FixedAgent: () => null,
}));
vi.mock('@/components/features/stations/FixedRepositories', () => ({
  FixedRepositories: () => null,
}));
vi.mock('@/components/shared/chat-input/ChatInput', () => ({
  ChatInput: ({
    heldBecause,
    onSend,
  }: {
    heldBecause?: (written: string) => string | null;
    onSend: (message: Sent, restore: () => void) => void;
  }) => (
    <button
      type="button"
      title={heldBecause?.('Yes') ?? undefined}
      onClick={() => onSend({ body: 'Yes' }, restore)}
    >
      Send
    </button>
  ),
}));

const composer = (props: {
  heldBecause?: (written: string) => string | null;
  onSent?: (body: string) => void;
}) => (
  <RunComposer
    slug="acme"
    teamId="team_1"
    runId="run_1"
    taskId="task_1"
    station="Implementation"
    stoppable={false}
    yourMessage="answer"
    {...props}
  />
);

describe('RunComposer', () => {
  it('says why what is written cannot be sent yet', () => {
    render(composer({ heldBecause: (written) => `Not yet: ${written}` }));

    expect(screen.getByTitle('Not yet: Yes')).toBeInTheDocument();
  });

  it('tells what was sent, and brings the text back when that fails', () => {
    const onSent = vi.fn();
    render(composer({ onSent }));

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSent).toHaveBeenCalledWith('Yes');
    expect(restore).not.toHaveBeenCalled();

    send.mock.calls[0]?.[1].onError();

    expect(restore).toHaveBeenCalledOnce();
  });
});
