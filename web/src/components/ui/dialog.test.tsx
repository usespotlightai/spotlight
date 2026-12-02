import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

function Opener({ autoFocus }: { autoFocus: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button>Before</Button>
      <Button onClick={() => setOpen(true)}>Create token</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Create a token</DialogTitle>
          <input aria-label="Name" autoFocus={autoFocus} />
          <Button>Create</Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it.each([false, true])(
    'returns focus to the opener on Escape (autoFocus field: %s)',
    async (autoFocus) => {
      const user = userEvent.setup();
      render(<Opener autoFocus={autoFocus} />);

      await user.tab();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Create token' })).toHaveFocus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus());

      await user.keyboard('{Escape}');

      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Create token' }),
        ).toHaveFocus(),
      );
    },
  );

  it('returns focus to the opener of each open, not the first one', async () => {
    const user = userEvent.setup();
    function TwoOpeners() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>First</Button>
          <Button onClick={() => setOpen(true)}>Second</Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>Create a token</DialogTitle>
              <input aria-label="Name" autoFocus />
            </DialogContent>
          </Dialog>
        </>
      );
    }
    render(<TwoOpeners />);

    for (const name of ['First', 'Second']) {
      screen.getByRole('button', { name }).focus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus());
      await user.keyboard('{Escape}');
      await waitFor(() =>
        expect(screen.getByRole('button', { name })).toHaveFocus(),
      );
    }
  });

  it('closes with one Escape while an icon button shows its tooltip', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delay={0}>
        <Dialog defaultOpen>
          <DialogContent>
            <DialogTitle>New task</DialogTitle>
            <input aria-label="Task title" />
            <Tooltip>
              <TooltipTrigger iconOnly delay={0} render={<Button />}>
                <span aria-hidden>+</span>
                <span className="sr-only">Attach files</span>
              </TooltipTrigger>
              <TooltipContent>Attach files</TooltipContent>
            </Tooltip>
          </DialogContent>
        </Dialog>
      </TooltipProvider>,
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Task title')).toHaveFocus(),
    );

    await user.tab();
    expect(screen.getByRole('button', { name: 'Attach files' })).toHaveFocus();
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot=tooltip-content]'),
      ).toBeInTheDocument(),
    );

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });
});
