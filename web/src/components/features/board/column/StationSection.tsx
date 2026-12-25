import { useDroppable } from '@dnd-kit/core';
import { ChevronDown, Plus } from 'lucide-react';
import type { ReactNode } from 'react';

import { StationIcon } from '@/components/features/board/column/StationIcon';
import { DropIndicator } from '@/components/features/board/task/DropIndicator';
import { ShortcutHint } from '@/components/shared/shortcut/ShortcutHint';
import { Disclosure } from '@/components/shell/layout/Disclosure';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type StationSectionProps = {
  id: string;
  name: string;
  count: number;
  color: string;
  selectedCount: number;
  open: boolean;
  onToggle: () => void;
  share: number;
  to?: string;
  onAddTask?: () => void;
  entry?: boolean;
  landing?: boolean;
  children?: ReactNode;
};

export function StationSection({
  id,
  name,
  count,
  color,
  selectedCount,
  open,
  onToggle,
  share,
  to,
  onAddTask,
  entry = false,
  landing,
  children,
}: StationSectionProps) {
  const { setNodeRef } = useDroppable({ id, data: { kind: 'station' } });

  return (
    <section
      ref={setNodeRef}
      data-slot="station-section"
      className="relative flex flex-col"
    >
      <header
        style={{
          backgroundImage: `linear-gradient(to right, ${color}1f, transparent 60%)`,
        }}
        className="sticky top-0 z-20 mx-1.5 relative flex h-9 shrink-0 select-none items-center gap-2 rounded-md bg-accent px-3"
      >
        {landing === true && <DropIndicator edge="bottom" />}

        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={name}
          className="relative flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors after:absolute after:-inset-2.5 hover:text-foreground"
        >
          <ChevronDown
            className={cn('size-3 transition-transform', !open && '-rotate-90')}
            aria-hidden
          />
        </button>

        <StationIcon share={share} color={color} className="-mr-1.5" />

        <h2 className="flex min-w-0 font-medium text-foreground text-sm">
          {nonEmpty(to) ? (
            <TrailLink
              to={to}
              draggable={false}
              className="truncate px-1.5 py-0.5 outline-none"
            >
              {name}
            </TrailLink>
          ) : (
            <span className="truncate px-1.5 py-0.5">{name}</span>
          )}
        </h2>

        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {count}
        </span>

        {!open && selectedCount > 0 && (
          <span className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs tabular-nums">
            <span aria-hidden>{'•'}</span>
            {t('board.stationSection.selected', {
              count: selectedCount,
            })}
          </span>
        )}

        {onAddTask && (
          <Tooltip>
            <TooltipTrigger
              iconOnly
              render={
                <button
                  type="button"
                  onClick={onAddTask}
                  aria-label={t('board.stationSection.addTaskToName', { name })}
                  className="relative ml-auto flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors after:absolute after:-inset-2 hover:bg-foreground/10 hover:text-foreground"
                />
              }
            >
              <Plus className="size-3.5" aria-hidden />
            </TooltipTrigger>
            <TooltipContent align="end">
              {entry ? (
                <ShortcutHint id="task.create">
                  {t('board.stationSection.createATask')}
                </ShortcutHint>
              ) : (
                t('board.stationSection.createATaskInName', { name })
              )}
            </TooltipContent>
          </Tooltip>
        )}
      </header>

      <Disclosure open={open} slot="station-tasks" className="gap-0">
        {children}
      </Disclosure>
    </section>
  );
}
