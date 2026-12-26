import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { SquareCheck } from 'lucide-react';
import { useState } from 'react';

import { StationIcon } from '@/components/features/board/column/StationIcon';
import { AssigneePicker } from '@/components/features/board/task/AssigneePicker';
import { DropIndicator } from '@/components/features/board/task/DropIndicator';
import { TaskLinkChips } from '@/components/features/board/task/TaskLinkChips';
import { TaskRowPills } from '@/components/features/board/task/TaskRowPills';
import { CommandScope } from '@/components/shell/command/CommandScope';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { Checkbox } from '@/components/ui/checkbox';
import { useFocusWithin } from '@/hooks/useFocusWithin';
import { useMenuActions } from '@/hooks/useMenuActions';
import { t } from '@/lib/i18n';
import type { TaskPullRequest } from '@/lib/pull-request-state';
import { createdOn, type Task } from '@/lib/task';
import { cn } from '@/lib/utils';

type TaskRowProps = {
  task: Task;
  pullRequests: readonly TaskPullRequest[];
  teamId: string;
  to: string;
  stateTo?: string;
  stationColor: string;
  stationShare: number;
  selected: boolean;
  landing?: 'above' | 'below';
  mergeTop: boolean;
  mergeBottom: boolean;
  onSelectedChange: (selected: boolean) => void;
};

export function TaskRow({
  task,
  pullRequests,
  teamId,
  to,
  stateTo,
  stationColor,
  stationShare,
  selected,
  landing,
  mergeTop,
  mergeBottom,
  onSelectedChange,
}: TaskRowProps) {
  // No `attributes`: they make the row a focusable button around its own
  // controls. Tasks move by keyboard with "Move to a station", not by drag.
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({
      id: task.id,
      data: { kind: 'task', stationId: task.stationId },
      animateLayoutChanges: () => false,
    });
  const { focused, handlers } = useFocusWithin();
  const [hovered, setHovered] = useState(false);
  const menu = useMenuActions([
    {
      label: selected ? t('board.taskRow.deselect') : t('board.taskRow.select'),
      icon: SquareCheck,
      onSelect: () => onSelectedChange(!selected),
    },
  ]);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...listeners}
      {...handlers}
      {...menu}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      data-slot="task-row"
      data-list-item
      className={cn(
        'group/task relative mx-1.5 select-none rounded-md [-webkit-touch-callout:none] first:mt-0.5 last:mb-0.5',
        isDragging && 'opacity-40',
        mergeTop && 'rounded-t-none',
        mergeBottom && 'rounded-b-none',
      )}
    >
      {landing && (
        <DropIndicator edge={landing === 'above' ? 'top' : 'bottom'} />
      )}

      <span className="pointer-events-none absolute top-0 left-3 z-10 flex h-10 w-4 items-center justify-center">
        <Checkbox
          checked={selected}
          onCheckedChange={onSelectedChange}
          aria-label={t('board.taskRow.selectLabel', { title: task.title })}
          className={cn(
            'pointer-events-auto relative opacity-0 transition-opacity',
            'pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-3',
            'focus-visible:opacity-100 group-hover/task:opacity-100',
            selected && 'opacity-100',
          )}
        />
      </span>

      <div
        className={cn(
          'grid min-h-10 min-w-0 grid-cols-[1rem_auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-[inherit] px-3 py-2 transition-colors',
          '@xl/pane:flex @xl/pane:h-10 @xl/pane:py-0',
          selected ? 'bg-selected' : 'group-hover/task:bg-accent',
          'group-has-[a:focus-visible]/task:ring-1 group-has-[a:focus-visible]/task:ring-primary group-has-[a:focus-visible]/task:ring-inset',
        )}
      >
        <span className="w-4 shrink-0" aria-hidden />

        <StationIcon
          share={stationShare}
          color={stationColor}
          className="-mr-1.5"
        />

        <span className="flex min-w-0 flex-auto pl-1.5">
          <TrailLink
            to={to}
            draggable={false}
            title={task.title}
            className="-my-2 truncate py-2 text-foreground text-sm outline-none"
          >
            {task.title}
          </TrailLink>
        </span>

        <span className="col-start-3 row-start-2 flex gap-1.5 pl-1.5 empty:hidden @xl/pane:hidden">
          <TaskLinkChips task={task} />
        </span>

        <TaskRowPills
          task={task}
          pullRequests={pullRequests}
          stateTo={stateTo}
        />

        <CommandScope active={focused || hovered} rank={hovered ? 3 : 2}>
          <AssigneePicker teamId={teamId} task={task} className="-ml-1" />
        </CommandScope>

        <time
          dateTime={task.createdAt}
          className="ml-2 hidden w-20 shrink-0 text-right text-muted-foreground text-xs tabular-nums @xl/pane:block"
        >
          {createdOn(task.createdAt)}
        </time>
      </div>
    </li>
  );
}
