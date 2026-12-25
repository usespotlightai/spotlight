import { Plus } from 'lucide-react';

import { WithTooltip } from '@/components/shared/WithTooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useTasks } from '@/hooks/api/useTasks';
import type { StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  blockerCandidates,
  type LinkedTask,
  linkedTaskOf,
  type Task,
} from '@/lib/task';

type AddBlockerMenuProps = {
  teamId: string;
  task: Task;
  stations: readonly StationResponseDto[];
  onAdd: (blocker: LinkedTask) => void;
};

export function AddBlockerMenu({
  teamId,
  task,
  stations,
  onAdd,
}: AddBlockerMenuProps) {
  const { data: tasks } = useTasks(teamId);
  const candidates = blockerCandidates(task, tasks ?? []);

  return (
    <DropdownMenu>
      <WithTooltip tooltip={t('board.addBlockerMenu.theTaskStartsWhenEach')}>
        <DropdownMenuTrigger className="flex h-7 pointer-coarse:h-10 w-full items-center gap-2 rounded-md px-2 text-left text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground data-[popup-open]:bg-accent">
          <Plus className="size-4 shrink-0" aria-hidden />
          <span className="truncate">
            {t('board.addBlockerMenu.addBlocker')}
          </span>
        </DropdownMenuTrigger>
      </WithTooltip>

      <DropdownMenuContent align="start" className="max-h-80 w-64">
        <DropdownMenuGroup>
          {candidates.length === 0 && (
            <p className="px-2 py-1.5 text-muted-foreground text-sm">
              {t('board.addBlockerMenu.noOtherOpenTasks')}
            </p>
          )}
          {candidates.map((candidate) => (
            <DropdownMenuItem
              key={candidate.id}
              onClick={() => onAdd(linkedTaskOf(candidate, teamId, stations))}
            >
              <span className="truncate">{candidate.title}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
