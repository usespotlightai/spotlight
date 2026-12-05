import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SandboxServerPills } from '@/components/features/sandbox/SandboxServerPills';
import type { TaskServerResponseDto } from '@/lib/api';

const mutate = vi.fn();

vi.mock('@/hooks/api/useStartServer', () => ({
  useStartServer: () => ({ mutate, isPending: false }),
}));

const VITE: TaskServerResponseDto = {
  port: 5173,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'node_modules/.bin/vite'],
  cwd: '/workspace/web',
  title: null,
  label: null,
  state: 'running',
};

const pills = (servers: TaskServerResponseDto[]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SandboxServerPills taskId="task_1" servers={servers} />
    </QueryClientProvider>,
  );

const pill = (server: TaskServerResponseDto) => pills([server]);

const inDesktop = (
  forward: (
    task: string,
    port: number,
    starting?: boolean,
  ) => Promise<string | null>,
) =>
  Object.assign(window, {
    spotlightDesktop: {
      platform: 'darwin',
      setBadge() {},
      show() {},
      authorize() {},
      forward,
    },
  });

describe('SandboxServerPill', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'spotlightDesktop');
    mutate.mockReset();
  });

  it('forwards the server through the desktop app on a click', async () => {
    const forward = vi.fn(async () => 'http://localhost:5173');
    inDesktop(forward);

    pill(VITE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open vite on port 5173 on this computer',
      }),
    );

    await waitFor(() =>
      expect(forward).toHaveBeenCalledWith('task_1', 5173, false),
    );
  });

  it('shows the command that forwards the server in a browser', async () => {
    pill(VITE);

    await userEvent.hover(
      screen.getByRole('button', { name: 'vite on port 5173' }),
    );

    expect(
      await screen.findByRole('button', { name: 'Copy command' }),
    ).toBeInTheDocument();
    expect(document.body.textContent).toContain(
      'spotlight forward task_1 5173',
    );
  });

  it('shows one card that moves from pill to pill', async () => {
    pills([VITE, { ...VITE, port: 8001, title: 'Weekly report' }]);

    await userEvent.hover(
      screen.getByRole('button', { name: 'vite on port 5173' }),
    );
    expect(await screen.findByText('In /workspace/web')).toBeInTheDocument();

    await userEvent.hover(
      screen.getByRole('button', { name: 'Weekly report on port 8001' }),
    );
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-slot="hover-card-content"]'),
      ).toHaveLength(1),
    );
    expect(
      await screen.findByText('Listens on 127.0.0.1 port 8001'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Listens on 127.0.0.1 port 5173'),
    ).not.toBeInTheDocument();
  });

  it('names the server by the label the agent gave it', () => {
    pill({ ...VITE, label: 'Web app' });

    expect(
      screen.getByRole('button', { name: 'Web app on port 5173' }),
    ).toBeInTheDocument();
  });

  it('names the server by the title of its page over the agent’s label', () => {
    pill({ ...VITE, title: 'Widgets', label: 'Web app' });

    expect(
      screen.getByRole('button', { name: 'Widgets on port 5173' }),
    ).toBeInTheDocument();
  });

  it('starts a stopped server again on a click', async () => {
    pill({ ...VITE, state: 'stopped' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Start vite on port 5173 again' }),
    );

    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        { taskId: 'task_1', port: 5173 },
        expect.anything(),
      ),
    );
  });

  it('starts a stopped server and opens it at once in the desktop app, which waits for it to start', async () => {
    const forward = vi.fn(async () => 'http://localhost:5173');
    inDesktop(forward);

    pill({ ...VITE, state: 'stopped' });
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Start vite on port 5173 again and open it on this computer',
      }),
    );

    await waitFor(() =>
      expect(forward).toHaveBeenCalledWith('task_1', 5173, true),
    );
    expect(mutate).toHaveBeenCalledWith(
      { taskId: 'task_1', port: 5173 },
      expect.anything(),
    );
  });

  it('shows a server as starting while it does not listen yet', async () => {
    mutate.mockImplementation(
      (_input: unknown, handlers: { onSuccess: (outcome: string) => void }) =>
        handlers.onSuccess('started'),
    );

    pill({ ...VITE, state: 'stopped' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Start vite on port 5173 again' }),
    );

    expect(
      await screen.findByRole('button', { name: 'Starting vite on port 5173' }),
    ).toBeDisabled();
  });

  it('asks again while the task’s sandbox opens, and then starts the server', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const outcomes = ['opening', 'opening', 'started'];
    mutate.mockImplementation(
      (
        _input: unknown,
        handlers: {
          onSuccess: (outcome: string) => void;
          onSettled: () => void;
        },
      ) => {
        handlers.onSuccess(outcomes.shift() ?? 'started');
        handlers.onSettled();
      },
    );

    try {
      pill({ ...VITE, state: 'stopped' });
      fireEvent.click(
        screen.getByRole('button', { name: 'Start vite on port 5173 again' }),
      );

      expect(
        await screen.findByRole('button', {
          name: 'Opening the sandbox to start vite on port 5173',
        }),
      ).toBeDisabled();

      await vi.advanceTimersByTimeAsync(6_000);

      expect(
        await screen.findByRole('button', {
          name: 'Starting vite on port 5173',
        }),
      ).toBeDisabled();
      expect(mutate).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up five minutes after the click, the time the sandbox took to open included', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const clicked = Date.now();
    mutate.mockImplementation(
      (
        _input: unknown,
        handlers: {
          onSuccess: (outcome: string) => void;
          onSettled: () => void;
        },
      ) => {
        handlers.onSuccess(
          Date.now() - clicked < 270_000 ? 'opening' : 'started',
        );
        handlers.onSettled();
      },
    );

    try {
      pill({ ...VITE, state: 'stopped' });
      fireEvent.click(
        screen.getByRole('button', { name: 'Start vite on port 5173 again' }),
      );

      await vi.advanceTimersByTimeAsync(273_000);
      expect(
        await screen.findByRole('button', {
          name: 'Starting vite on port 5173',
        }),
      ).toBeDisabled();

      await vi.advanceTimersByTimeAsync(28_000);
      expect(
        await screen.findByRole('button', {
          name: 'Start vite on port 5173 again',
        }),
      ).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
});
