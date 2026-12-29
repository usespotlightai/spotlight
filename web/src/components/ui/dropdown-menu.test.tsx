import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const copied = vi.fn<() => void>();
const deleted = vi.fn<() => void>();
const madeMember = vi.fn<() => void>();

function Menu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onClick={copied}>Copy link</DropdownMenuItem>
        <DropdownMenuItem onClick={deleted}>Delete</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Change role</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem>Admin</DropdownMenuItem>
            <DropdownMenuItem onClick={madeMember}>Member</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A computer so busy that the next frame does not come while the keys do. */
const holdFrames = () => {
  const held = new Map<number, FrameRequestCallback>();
  let last = 0;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    last += 1;
    held.set(last, run);
    return last;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => held.delete(id));

  return () =>
    act(() => {
      const due = [...held.values()];
      held.clear();
      due.forEach((run) => run(performance.now()));
    });
};

describe('DropdownMenu, with keys that come before the next frame', () => {
  beforeEach(() => {
    copied.mockReset();
    deleted.mockReset();
    madeMember.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs the item the arrow went to, not the first one', async () => {
    const user = userEvent.setup();
    render(<Menu />);
    await user.tab();
    const nextFrame = holdFrames();

    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    nextFrame();

    expect(copied).not.toHaveBeenCalled();
    expect(deleted).toHaveBeenCalledOnce();
  });

  it('moves within a submenu that has just opened', async () => {
    const user = userEvent.setup();
    render(<Menu />);
    await user.tab();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Copy link' })).toHaveFocus(),
    );
    await user.keyboard('{ArrowDown}{ArrowDown}');
    holdFrames();

    await user.keyboard('{ArrowRight}{ArrowDown}{Enter}');

    expect(madeMember).toHaveBeenCalledOnce();
  });
});
