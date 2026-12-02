import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

function Toolbar() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger iconOnly aria-label="Copy">
          C
        </TooltipTrigger>
        <TooltipContent>Copy the command</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger iconOnly aria-label="Delete">
          D
        </TooltipTrigger>
        <TooltipContent>Delete the host</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger>Inbox</TooltipTrigger>
        <TooltipContent>Go to Inbox</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

const elapse = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe('Tooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const user = () =>
    userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  it('names an icon soon after the pointer rests on it', async () => {
    render(<Toolbar />);

    await user().hover(screen.getByRole('button', { name: 'Copy' }));
    await elapse(100);
    expect(screen.queryByText('Copy the command')).not.toBeInTheDocument();

    await elapse(100);
    expect(screen.getByText('Copy the command')).toBeInTheDocument();
  });

  it('waits longer before adding detail to a trigger that shows its own text', async () => {
    render(<Toolbar />);

    await user().hover(screen.getByRole('button', { name: 'Inbox' }));
    await elapse(500);
    expect(screen.queryByText('Go to Inbox')).not.toBeInTheDocument();

    await elapse(300);
    expect(screen.getByText('Go to Inbox')).toBeInTheDocument();
  });

  it('opens the next tooltip at once while one is open', async () => {
    render(<Toolbar />);
    const pointer = user();

    await pointer.hover(screen.getByRole('button', { name: 'Copy' }));
    await elapse(200);
    expect(screen.getByText('Copy the command')).toBeInTheDocument();

    await pointer.hover(screen.getByRole('button', { name: 'Delete' }));
    await elapse(0);
    expect(screen.getByText('Delete the host')).toBeInTheDocument();
  });
});

const shortcut = vi.fn();
const escaped = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    shortcut();
  }
};

describe('Tooltip and Escape', () => {
  afterEach(() => {
    document.removeEventListener('keydown', escaped);
    shortcut.mockReset();
  });

  it('marks the Escape that closes it as handled, so app Escape shortcuts ignore it', async () => {
    document.addEventListener('keydown', escaped);
    const user = userEvent.setup();
    render(
      <TooltipProvider delay={0}>
        <Tooltip>
          <TooltipTrigger iconOnly delay={0} render={<Button />}>
            <span aria-hidden>+</span>
            <span className="sr-only">Attach files</span>
          </TooltipTrigger>
          <TooltipContent>Attach files</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );

    await user.tab();
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot=tooltip-content]'),
      ).toBeInTheDocument(),
    );
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(
        document.querySelector('[data-slot=tooltip-content]'),
      ).not.toBeInTheDocument(),
    );
    expect(shortcut).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(shortcut).toHaveBeenCalledTimes(1);
  });
});
