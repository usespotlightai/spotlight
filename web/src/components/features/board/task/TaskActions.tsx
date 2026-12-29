import { Link, MoreHorizontal, RotateCcw, Trash } from 'lucide-react';
import { useState } from 'react';

import { DeleteTaskDialog } from '@/components/features/board/task/DeleteTaskDialog';
import { StartOverDialog } from '@/components/features/runs/StartOverDialog';
import { ShortcutKeys } from '@/components/shared/shortcut/ShortcutKeys';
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

      <DeleteTaskDialog
        title={title}
        running={running}
        open={confirming}
        onOpenChange={setConfirming}
        onDelete={onDelete}
      />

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
