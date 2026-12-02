import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TaskActions } from '@/components/features/board/task/TaskActions';

const renderActions = (onDelete = vi.fn()) => {
  render(
    <TaskActions
      title="Fix the login"
      href="https://app.example/w/acme/team/t1/tasks/k1"
      running={false}
      onDelete={onDelete}
    />,
  );
  return onDelete;
};

const openFromKeyboard = async () => {
  const user = userEvent.setup();
  await user.tab();
  await user.keyboard('{Enter}');
  await screen.findByRole('menu');
  return user;
};

describe('TaskActions', () => {
  it('opens from the keyboard on Copy link, not on Delete task', async () => {
    renderActions();

    await openFromKeyboard();

    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Copy link' })).toHaveFocus(),
    );
  });

  it('copies the link to the task', async () => {
    renderActions();
    const user = await openFromKeyboard();

    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));

    await expect(navigator.clipboard.readText()).resolves.toBe(
      'https://app.example/w/acme/team/t1/tasks/k1',
    );
  });

  it('asks before it deletes, and keeps the task on Keep it', async () => {
    const onDelete = renderActions();
    const user = await openFromKeyboard();

    await user.click(screen.getByRole('menuitem', { name: /Delete task/ }));

    const confirm = await screen.findByRole('dialog', {
      name: 'Delete "Fix the login"?',
    });
    expect(confirm).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Keep it' }));

    expect(onDelete).not.toHaveBeenCalled();
  });

  it('deletes after the person confirms', async () => {
    const onDelete = renderActions();
    const user = await openFromKeyboard();

    await user.click(screen.getByRole('menuitem', { name: /Delete task/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Delete task' }),
    );

    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('returns focus to Task options when Escape closes the menu', async () => {
    renderActions();
    const user = await openFromKeyboard();

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Task options' })).toHaveFocus();
  });

  it('returns focus to Task options when Escape closes the confirmation', async () => {
    renderActions();
    const user = await openFromKeyboard();

    await user.keyboard('{ArrowDown}{Enter}');
    await screen.findByRole('dialog');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus(),
    );

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Task options' }),
      ).toHaveFocus(),
    );
  });
});
