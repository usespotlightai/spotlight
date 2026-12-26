import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCard } from '@/components/features/inbox/conversation/approval/ApprovalCard';
import { CommandsProvider } from '@/components/shell/command/CommandsProvider';
import type { Approval } from '@/lib/approval';
import { type Docked, DockedContext } from '@/lib/decision-tray';

const COMMENT: Approval = {
  kind: 'tool-call',
  name: 'linear.comment',
  because: 'It posts publicly, under the team’s name.',
  inputs: [
    { name: 'body', value: 'Fixed.' },
    { name: 'issue', value: 'ENG-12' },
  ],
  status: 'pending',
  edited: null,
  intent: 'post the drain summary on the issue, publicly under the team’s name',
  askedOf: null,
};

const EXECUTE: Approval = {
  kind: 'harness-permission',
  name: 'claude-code execute',
  because: 'The harness asked before doing it.',
  inputs: [{ name: 'title', value: 'kubectl logs deploy/api --since=1h' }],
  status: 'pending',
  edited: null,
  intent: null,
  askedOf: null,
};

const showing = (approval: Approval, onDecide = vi.fn()) => {
  render(
    <ApprovalCard approval={approval} pending={false} onDecide={onDecide} />,
  );

  return onDecide;
};

describe('ApprovalCard', () => {
  it('asks the agent’s intent as its title, then shows the action itself', () => {
    showing(COMMENT);

    expect(screen.getByText('Fixed.')).toBeInTheDocument();
    expect(screen.getByText('ENG-12')).toBeInTheDocument();
    expect(screen.queryByText(COMMENT.because)).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'Post the drain summary on the issue, publicly under the team’s name?',
      }),
    ).toBeInTheDocument();
  });

  it('names the tool and why it asks, where the agent gave no intent', () => {
    showing(EXECUTE);

    expect(
      screen.getByRole('heading', { name: 'Approve this request?' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The harness asked before doing it.'),
    ).toBeInTheDocument();
  });

  it('approves it unchanged', async () => {
    const onDecide = showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    );

    expect(onDecide).toHaveBeenCalledWith({ approve: true, body: '' });
  });

  it('lets only the assigned approver approve it, and anyone dismiss it', async () => {
    const onDecide = vi.fn();
    render(
      <ApprovalCard
        approval={{ ...COMMENT, askedOf: { id: 'user_alice', name: 'Alice' } }}
        viewerId="user_bob"
        pending={false}
        onDecide={onDecide}
      />,
    );

    const approve = screen.getByRole('button', {
      name: 'Approve linear.comment',
    });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription('Only Alice can approve this');
    expect(screen.getByText('Only Alice can approve this')).toHaveClass(
      'sr-only',
    );
    expect(
      screen.queryByRole('button', { name: 'Edit linear.comment' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Dismiss linear.comment' }),
    ).toBeEnabled();
  });

  it('lets the assigned approver approve it', async () => {
    const onDecide = vi.fn();
    render(
      <ApprovalCard
        approval={{ ...COMMENT, askedOf: { id: 'user_alice', name: 'Alice' } }}
        viewerId="user_alice"
        pending={false}
        onDecide={onDecide}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    );

    expect(onDecide).toHaveBeenCalledWith({ approve: true, body: '' });
    expect(screen.queryByText(/Only .* can approve this/)).toBeNull();
  });

  it('approves it with what the person changed', async () => {
    const onDecide = showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );
    const body = screen.getByRole('textbox', { name: 'body' });
    await userEvent.clear(body);
    await userEvent.type(body, 'Fixed in #41.');
    await userEvent.click(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    );

    expect(onDecide).toHaveBeenCalledWith({
      approve: true,
      body: '',
      inputs: [
        { name: 'body', value: 'Fixed in #41.' },
        { name: 'issue', value: 'ENG-12' },
      ],
    });
  });

  it('approves it unchanged where the edits changed nothing', async () => {
    const onDecide = showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    );

    expect(onDecide).toHaveBeenCalledWith({
      approve: true,
      body: '',
      inputs: undefined,
    });
  });

  it('approves nothing while an input is left blank', async () => {
    showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );
    await userEvent.clear(screen.getByRole('textbox', { name: 'body' }));

    expect(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    ).toBeDisabled();
  });

  it('leaves the edit once someone else decided it', async () => {
    const { rerender } = render(
      <ApprovalCard approval={COMMENT} pending={false} onDecide={vi.fn()} />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );
    expect(screen.getByRole('textbox', { name: 'body' })).toBeInTheDocument();

    rerender(
      <ApprovalCard
        approval={{ ...COMMENT, status: 'approved' }}
        pending={false}
        onDecide={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('textbox', { name: 'body' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel/ })).toBeNull();
  });

  it('leaves the edit once a newer ask takes the turn', async () => {
    const { rerender } = render(
      <ApprovalCard approval={COMMENT} pending={false} onDecide={vi.fn()} />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );

    rerender(<ApprovalCard approval={COMMENT} pending={false} />);

    expect(
      screen.queryByRole('textbox', { name: 'body' }),
    ).not.toBeInTheDocument();
  });

  it('starts afresh when a decision is undone and it asks again', async () => {
    const { rerender } = render(
      <ApprovalCard approval={COMMENT} pending={false} onDecide={vi.fn()} />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );

    rerender(
      <ApprovalCard
        approval={{ ...COMMENT, status: 'approved' }}
        pending={false}
        onDecide={vi.fn()}
      />,
    );
    rerender(
      <ApprovalCard approval={COMMENT} pending={false} onDecide={vi.fn()} />,
    );

    expect(
      screen.queryByRole('textbox', { name: 'body' }),
    ).not.toBeInTheDocument();
  });

  it('clears the reason on cancel, so dismissing again starts afresh', async () => {
    showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss linear.comment' }),
    );
    await userEvent.type(
      screen.getByRole('textbox', {
        name: 'Reason for dismissing linear.comment',
      }),
      'Not yet.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss linear.comment' }),
    );

    expect(
      screen.getByRole('textbox', {
        name: 'Reason for dismissing linear.comment',
      }),
    ).toHaveValue('');
  });

  it('puts the edits away on cancel', async () => {
    showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Edit linear.comment' }),
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'body' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByText('Fixed.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('dismisses it with the reason the person gives the agent', async () => {
    const onDecide = showing(COMMENT);

    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss linear.comment' }),
    );
    await userEvent.type(
      screen.getByRole('textbox', {
        name: 'Reason for dismissing linear.comment',
      }),
      'Not before the release.',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss linear.comment' }),
    );

    expect(onDecide).toHaveBeenCalledWith({
      approve: false,
      body: 'Not before the release.',
    });
  });

  it('copies the action to run it elsewhere', async () => {
    const user = userEvent.setup();
    showing(EXECUTE);

    await user.click(
      screen.getByRole('button', { name: 'Copy claude-code execute' }),
    );

    await expect(navigator.clipboard.readText()).resolves.toBe(
      'kubectl logs deploy/api --since=1h',
    );
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('offers no edit for what a harness asked, which takes only a yes or a no', () => {
    showing(EXECUTE);

    expect(
      screen.queryByRole('button', { name: 'Edit claude-code execute' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Approve claude-code execute' }),
    ).toBeInTheDocument();
  });

  it('says it was approved with the person’s changes, and shows what runs', () => {
    showing({
      ...COMMENT,
      status: 'approved',
      edited: [
        { name: 'body', value: 'Fixed in #41.' },
        { name: 'issue', value: 'ENG-12' },
      ],
    });

    expect(
      screen.getByRole('heading', { name: 'Request approved with changes' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Fixed in #41.')).toBeInTheDocument();
    expect(screen.getByText('(modified)')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Approve linear.comment' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss linear.comment' }),
    ).not.toBeInTheDocument();
  });

  it('titles it as approved or dismissed', () => {
    const { rerender } = render(
      <ApprovalCard
        approval={{ ...COMMENT, status: 'approved' }}
        pending={false}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Request approved' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Approve this request?' }),
    ).not.toBeInTheDocument();

    rerender(
      <ApprovalCard
        approval={{ ...COMMENT, status: 'dismissed' }}
        pending={false}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Dismissed' }),
    ).toBeInTheDocument();
  });

  describe('keyboard', () => {
    const showingWithKeys = (
      approval: Approval,
      onDecide = vi.fn(),
      docked: Docked | null = null,
    ) => {
      render(
        <CommandsProvider>
          <DockedContext value={docked}>
            <ApprovalCard
              approval={approval}
              pending={false}
              onDecide={onDecide}
            />
          </DockedContext>
          <button type="button">Elsewhere</button>
        </CommandsProvider>,
      );

      return onDecide;
    };

    const approveKey = () =>
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: 'Enter',
        metaKey: true,
      });

    it('approves with Command Enter while the card has focus', () => {
      const onDecide = showingWithKeys(COMMENT);

      act(() =>
        screen.getByRole('button', { name: 'Dismiss linear.comment' }).focus(),
      );
      approveKey();

      expect(onDecide).toHaveBeenCalledWith({ approve: true, body: '' });
    });

    it('approves nothing with Command Enter while focus is elsewhere', () => {
      const onDecide = showingWithKeys(COMMENT);

      act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus());
      approveKey();

      expect(onDecide).not.toHaveBeenCalled();
    });

    it('approves with Command Enter from anywhere while the open tray shows it', () => {
      const onDecide = showingWithKeys(COMMENT, vi.fn(), {
        controls: null,
        active: true,
      });

      act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus());
      approveKey();

      expect(onDecide).toHaveBeenCalledWith({ approve: true, body: '' });
      expect(
        screen.getByRole('button', { name: 'Approve linear.comment' }),
      ).toHaveTextContent(/Approve/);
      expect(
        screen
          .getByRole('button', { name: 'Approve linear.comment' })
          .querySelector('[data-slot=shortcut-keys]'),
      ).toBeInTheDocument();
    });

    it('approves nothing with Command Enter from elsewhere while the tray hides it', () => {
      const onDecide = showingWithKeys(COMMENT, vi.fn(), {
        controls: null,
        active: false,
      });

      act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus());
      approveKey();

      expect(onDecide).not.toHaveBeenCalled();
      expect(
        screen
          .getByRole('button', { name: 'Approve linear.comment' })
          .querySelector('[data-slot=shortcut-keys]'),
      ).not.toBeInTheDocument();
    });

    it('shows Command Enter on Approve only while the key approves', async () => {
      showingWithKeys(COMMENT);
      const approve = screen.getByRole('button', {
        name: 'Approve linear.comment',
      });

      await userEvent.hover(approve);
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(
        document.querySelector('[data-slot="shortcut-hint"]'),
      ).not.toBeInTheDocument();

      await userEvent.unhover(approve);
      act(() =>
        screen.getByRole('button', { name: 'Dismiss linear.comment' }).focus(),
      );
      await userEvent.hover(approve);

      await waitFor(() =>
        expect(
          document.querySelector('[data-slot="shortcut-hint"]'),
        ).toBeInTheDocument(),
      );
    });

    it('approves nothing with a single key', () => {
      const onDecide = showingWithKeys(COMMENT);

      act(() =>
        screen.getByRole('button', { name: 'Dismiss linear.comment' }).focus(),
      );
      for (const key of ['Enter', 'y', 'a', 'e']) {
        fireEvent.keyDown(document.activeElement ?? document.body, { key });
      }

      expect(onDecide).not.toHaveBeenCalled();
    });

    it('approves what the person changed with Command Enter in a field', async () => {
      const onDecide = showingWithKeys(COMMENT);

      await userEvent.click(
        screen.getByRole('button', { name: 'Edit linear.comment' }),
      );
      const body = screen.getByRole('textbox', { name: 'body' });
      await userEvent.clear(body);
      await userEvent.type(body, 'Fixed in #41.');
      approveKey();

      expect(onDecide).toHaveBeenCalledWith(
        expect.objectContaining({
          approve: true,
          inputs: expect.arrayContaining([
            { name: 'body', value: 'Fixed in #41.' },
          ]) as unknown,
        }),
      );
    });
  });
});
