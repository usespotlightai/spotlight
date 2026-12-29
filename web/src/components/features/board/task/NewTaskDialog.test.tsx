import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NewTaskDialog } from '@/components/features/board/task/NewTaskDialog';
import type { NewTask } from '@/lib/task';

const created = vi.fn<(...args: unknown[]) => unknown>();
const uploaded = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@/lib/upload-attachment', () => ({
  uploadAttachment: (input: unknown) => uploaded(input),
}));

function Harness() {
  const [open, setOpen] = useState(true);

  return (
    <NewTaskDialog
      slug="acme"
      open={open}
      onOpenChange={setOpen}
      lineName="Default"
      stationName="Triage"
      onCreate={async (task: NewTask) => created(task)}
    />
  );
}

const renderDialog = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness />
    </QueryClientProvider>,
  );

const title = () => screen.getByRole('textbox', { name: 'Task title' });
const create = () => screen.getByRole('button', { name: 'Create task' });
const description = () =>
  screen.getByRole('textbox', { name: 'Task description' });

const attach = () =>
  fireEvent.paste(title(), {
    clipboardData: {
      files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })],
    },
  });

beforeEach(() => {
  localStorage.clear();
  created.mockReset();
  uploaded.mockReset();
  uploaded.mockResolvedValue(undefined);
});

describe('NewTaskDialog', () => {
  it('says which line and station the task is going to', () => {
    renderDialog();

    const heading = screen.getByRole('heading');

    expect(heading).toHaveTextContent('Default');
    expect(heading).toHaveTextContent('Triage');
    expect(heading).toHaveTextContent('New task');
  });

  it('stays open while it creates the task, and closes once it is created', async () => {
    const user = userEvent.setup();
    let finish = () => {};
    created.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    renderDialog();

    await user.type(title(), 'Fix the queue');
    await user.click(create());
    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog')).toBeInTheDocument();

    finish();

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('does not create a task with no title', () => {
    renderDialog();

    expect(create()).toBeDisabled();
  });

  it('hands back the title that was typed', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(title(), 'Fix the queue');
    await user.click(create());

    expect(created).toHaveBeenCalledWith({
      title: 'Fix the queue',
      description: '',
      attachments: [],
    });
  });

  it('closes once the task is created', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(title(), 'Fix the queue');
    await user.click(create());

    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'Task title' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('stays open and empties itself when told to create more', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('switch', { name: /Create more/ }));
    await user.type(title(), 'Fix the queue');
    attach();
    await waitFor(() => expect(create()).toBeEnabled());
    await user.click(create());

    expect(created).toHaveBeenCalledTimes(1);
    expect(title()).toHaveValue('');
    expect(create()).toBeDisabled();
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
  });

  it('hands back the files attached along with the title', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(title(), 'Fix the queue');
    attach();
    expect(await screen.findByText('notes.txt')).toBeInTheDocument();
    await waitFor(() => expect(create()).toBeEnabled());
    await user.click(create());

    expect(created).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [expect.objectContaining({ name: 'notes.txt', size: 5 })],
      }),
    );
  });

  it('waits for a file to finish going up before creating', async () => {
    const user = userEvent.setup();
    uploaded.mockReturnValue(new Promise(() => {}));
    renderDialog();

    await user.type(title(), 'Fix the queue');
    attach();

    expect(create()).toBeDisabled();
  });

  it('creates no task while a file failed to go up, until it is removed', async () => {
    const user = userEvent.setup();
    uploaded.mockRejectedValue(new Error('down'));
    renderDialog();

    await user.type(title(), 'Fix the queue');
    attach();
    expect(await screen.findByText('Upload failed')).toBeInTheDocument();

    expect(create()).toBeDisabled();
  });

  it('stops the title at 200 characters', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(title());
    await user.paste('x'.repeat(200));
    await user.type(title(), 'more');

    expect(title()).toHaveValue('x'.repeat(200));
  });

  it('keeps the draft the server refuses and says why', async () => {
    const user = userEvent.setup();
    created.mockRejectedValue({
      statusCode: 422,
      message: 'Station is not accepting tasks.',
    });
    renderDialog();

    await user.type(title(), 'Fix the queue');
    await user.click(create());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Station is not accepting tasks.',
    );
    expect(title()).toHaveValue('Fix the queue');
  });

  it('creates the task on Cmd+Enter in the title', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(title(), 'Fix the queue');
    await user.keyboard('{Meta>}{Enter}{/Meta}');

    expect(created).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Fix the queue' }),
    );
  });

  it('creates the task on Ctrl+Enter in the description', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(title(), 'Fix the queue');
    fireEvent.keyDown(description(), { key: 'Enter', ctrlKey: true });

    await waitFor(() =>
      expect(created).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Fix the queue' }),
      ),
    );
  });
});
