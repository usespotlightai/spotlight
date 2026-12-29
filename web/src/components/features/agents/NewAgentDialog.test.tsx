import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { NewAgentDialog } from '@/components/features/agents/NewAgentDialog';
import { MOST_AGENTS } from '@/lib/agent-draft';
import { teamAgentOf } from '@/lib/agent-response';
import { teamAgent } from '@/mocks/world/agents';

const adding = vi.hoisted(() => ({
  isPending: false,
  isSuccess: false,
  error: null as Error | null,
  mutate: vi.fn(),
  reset: vi.fn(() =>
    Object.assign(adding, { isPending: false, isSuccess: false, error: null }),
  ),
}));

vi.mock('@/hooks/api/useAddAgent', () => ({ useAddAgent: () => adding }));

const dialog = (names: readonly string[]) => (
  <NewAgentDialog
    open
    onOpenChange={vi.fn()}
    onCreated={vi.fn()}
    teams={[
      {
        id: 'team_1',
        name: 'Platform',
        agents: names.map((name) => teamAgentOf(teamAgent(name, {}))),
      },
    ]}
  />
);

const OTHERS = Array.from({ length: MOST_AGENTS - 1 }, (_, at) => `Bot${at}`);

describe('NewAgentDialog', () => {
  it('does not take the agent that it creates for another one', async () => {
    Object.assign(adding, { isPending: false, isSuccess: false });

    const { rerender } = render(dialog(OTHERS));
    const name = screen.getByRole('textbox', { name: 'Name' });

    await userEvent.clear(name);
    await userEvent.type(name, 'Pip');

    // The list has it before the answer comes, and until the dialog is closed.
    for (const state of [
      { isPending: true, isSuccess: false },
      { isPending: false, isSuccess: true },
    ]) {
      Object.assign(adding, state);
      rerender(dialog([...OTHERS, 'Pip']));

      await userEvent.type(name, 'x');
      rerender(dialog([...OTHERS, 'Pip']));

      expect(name).toHaveValue('Pip');
      expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Creat/ })).toBeDisabled();
    }
  });

  it('checks the name again after a failed creation', async () => {
    Object.assign(adding, { isPending: false, isSuccess: false });

    const { rerender } = render(dialog([]));
    const name = screen.getByRole('textbox', { name: 'Name' });

    await userEvent.clear(name);
    await userEvent.type(name, 'Pip');
    Object.assign(adding, { isPending: true });
    rerender(dialog(['Pip']));
    Object.assign(adding, { isPending: false, error: new Error('Try again.') });
    rerender(dialog(['Pip']));

    expect(screen.getByText('Try again.')).toBeInTheDocument();
    expect(screen.getByText(/already exists/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Creat/ })).toBeDisabled();

    await userEvent.type(name, 'pa');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Creat/ })).toBeEnabled();
  });

  it('says that a name is taken', async () => {
    Object.assign(adding, { isPending: false, isSuccess: false });
    render(dialog(['Pip']));
    const name = screen.getByRole('textbox', { name: 'Name' });

    await userEvent.clear(name);
    await userEvent.type(name, 'pip');

    expect(screen.getByText(/already exists/)).toBeInTheDocument();
  });
});
