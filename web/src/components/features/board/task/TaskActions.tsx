import { MoreHorizontal, RotateCcw, Trash } from 'lucide-react';
import { useState } from 'react';

import { StartOverDialog } from '@/components/features/runs/StartOverDialog';
import { ShortcutKeys } from '@/components/shared/shortcut/ShortcutKeys';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCommands } from '@/hooks/useCommands';

type StartsOver = {
  teamId: string;
  taskId: string;
  station: string;
};

type TaskActionsProps = {
  title: string;
  running: boolean;
  startsOver?: StartsOver | null;
  onDelete: () => void;
};

export function TaskActions({
  title,
  running,
  startsOver = null,
  onDelete,
}: TaskActionsProps) {
  const [confirming, setConfirming] = useState(false);
  const [startingOver, setStartingOver] = useState(false);
  useCommands([{ id: 'task.delete', run: () => setConfirming(true) }]);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Task options"
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground data-[popup-open]:bg-foreground/10 data-[popup-open]:text-foreground"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" sideOffset={6} className="min-w-44">
          {startsOver && (
            <DropdownMenuItem
              closeOnClick
              onClick={() => setStartingOver(true)}
            >
              <RotateCcw className="size-3.5" aria-hidden />
              Start the run over
            </DropdownMenuItem>
          )}
          <DropdownMenuItem closeOnClick onClick={() => setConfirming(true)}>
            <Trash className="size-3.5" aria-hidden />
            Delete task
            <ShortcutKeys id="task.delete" plain className="ml-auto pl-4" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete "{title}"?</DialogTitle>
            <DialogDescription>
              {running &&
                'An agent is working on this task. Spotlight stops the run, and the changes that the agent did not push are lost. '}
              Spotlight also deletes the station notes on this task. You can’t
              undo this.
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="sm:justify-end">
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
            <Button variant="destructive" onClick={onDelete}>
              {running ? 'Stop run and delete' : 'Delete task'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {startsOver && (
        <StartOverDialog
          teamId={startsOver.teamId}
          taskId={startsOver.taskId}
          station={startsOver.station}
          open={startingOver}
          onOpenChange={setStartingOver}
        />
      )}
    </>
  );
}
