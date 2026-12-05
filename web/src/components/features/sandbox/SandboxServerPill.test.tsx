import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SandboxServerPill } from '@/components/features/sandbox/SandboxServerPill';
import type { TaskServerResponseDto } from '@/lib/api';

const VITE: TaskServerResponseDto = {
  port: 5173,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'node_modules/.bin/vite'],
  cwd: '/workspace/web',
};

const inDesktop = (
  forward: (task: string, port: number) => Promise<string | null>,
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
  });

  it('forwards the server through the desktop app on a click', async () => {
    const forward = vi.fn(async () => 'http://localhost:5173');
    inDesktop(forward);

    render(<SandboxServerPill taskId="task_1" server={VITE} />);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open vite on port 5173 on this computer',
      }),
    );

    await waitFor(() => expect(forward).toHaveBeenCalledWith('task_1', 5173));
  });

  it('shows the command that forwards the server in a browser', async () => {
    render(<SandboxServerPill taskId="task_1" server={VITE} />);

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
});
