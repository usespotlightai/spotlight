import { Link, MoreHorizontal, RotateCcw, Trash } from 'lucide-react';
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCommands } from '@/hooks/useCommands';
import { copyLink } from '@/lib/copy-link';
import { t } from '@/lib/i18n';

type StartsOver = {
  teamId: string;
  taskId: string;
  station: string;
};

type TaskActionsProps = {
  title: string;
  href: string;
  running: boolean;
  startsOver?: StartsOver | null;
  onDelete: () => void;
};

export function TaskActions({
  title,
  href,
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
          aria-label={t('board.taskActions.taskOptions')}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground data-[popup-open]:bg-foreground/10 data-[popup-open]:text-foreground"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" sideOffset={6} className="min-w-44">
          <DropdownMenuItem closeOnClick onClick={() => void copyLink(href)}>
            <Link className="size-3.5" aria-hidden />
            {t('board.taskActions.copyLink')}
          </DropdownMenuItem>

          {startsOver && (
            <DropdownMenuItem
              closeOnClick
              onClick={() => setStartingOver(true)}
            >
              <RotateCcw className="size-3.5" aria-hidden />
              {t('board.taskActions.startOver')}
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />

          <DropdownMenuItem
            closeOnClick
            variant="destructive"
            onClick={() => setConfirming(true)}
          >
            <Trash className="size-3.5" aria-hidden />
            {t('board.taskActions.deleteTask')}
            <ShortcutKeys id="task.delete" plain className="ml-auto pl-4" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('board.taskActions.deleteTitle', { title })}
            </DialogTitle>
            <DialogDescription>
              {running
                ? t('board.taskActions.deleteDescriptionRunning')
                : t('board.taskActions.deleteDescription')}
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="sm:justify-end">
            <Button variant="outline" onClick={() => setConfirming(false)}>
              {t('board.taskActions.keep')}
            </Button>
            <Button variant="destructive" onClick={onDelete}>
              {running
                ? t('board.taskActions.stopRunAndDelete')
                : t('board.taskActions.deleteTask')}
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
