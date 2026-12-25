import { ChevronsUpDown } from 'lucide-react';
import { useId, useState } from 'react';

import { StationIcon } from '@/components/features/board/column/StationIcon';
import { BlockedMark } from '@/components/features/board/task/BlockedMark';
import { ShortcutHint } from '@/components/shared/shortcut/ShortcutHint';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useCommands } from '@/hooks/useCommands';
import { useMe } from '@/hooks/useMe';
import type {
  StationResponseDto,
  TaskHandMoveResponseDto,
  TaskHoldResponseDto,
} from '@/lib/api';
import { heldUntilResumed, lockedHold } from '@/lib/hold';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { stationShare } from '@/lib/station';
import { handMoveDenial, handMoveHint } from '@/lib/task';
import { cn } from '@/lib/utils';

type Station = {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly kind: StationResponseDto['kind'];
};

type StationOptionProps = {
  station: Station;
  share: number;
  hint: string | null;
  denied: boolean;
};

function StationOption({ station, share, hint, denied }: StationOptionProps) {
  const nameId = useId();
  const hintId = useId();

  return (
    <Tooltip disabled={!nonEmpty(hint)}>
      <TooltipTrigger
        render={
          <DropdownMenuRadioItem
            value={station.id}
            disabled={denied}
            aria-labelledby={nameId}
            aria-describedby={nonEmpty(hint) ? hintId : undefined}
            className="group/option data-disabled:pointer-events-auto"
          />
        }
      >
        <StationIcon
          share={share}
          color={station.color}
          className="transition-[filter] group-focus/option:brightness-90"
        />
        <span id={nameId} className="truncate">
          {station.name}
        </span>
        {nonEmpty(hint) && (
          <span id={hintId} className="sr-only">
            {hint}
          </span>
        )}
      </TooltipTrigger>
      {nonEmpty(hint) && <TooltipContent side="right">{hint}</TooltipContent>}
    </Tooltip>
  );
}

type StationSelectProps = {
  stations: readonly Station[];
  value: string;
  held: TaskHoldResponseDto | null;
  handMoves: readonly TaskHandMoveResponseDto[];
  blocked?: boolean;
  onChange: (stationId: string) => void;
};

export function StationSelect({
  stations,
  value,
  held,
  handMoves,
  blocked = false,
  onChange,
}: StationSelectProps) {
  const shareOf = (stationId: string) =>
    stationShare(
      stations.findIndex((each) => each.id === stationId),
      stations.length,
    );

  const currentStation = stations.find((each) => each.id === value);
  const offered = stations.flatMap((station) => {
    const move = handMoves.find((each) => each.stationId === station.id);

    return move ? [{ station, move }] : [];
  });
  const [open, setOpen] = useState(false);
  const me = useMe();
  const locked = lockedHold(held);
  const stays = handMoveDenial({ stationId: value, handMoves });
  const shown = nonEmpty(stays)
    ? offered.filter(({ station }) => station.id === value)
    : offered;
  useCommands(
    shown.length > 1
      ? [
          {
            id: 'task.station',
            run: () => setOpen(true),
            enabled: () => !locked,
          },
        ]
      : [],
  );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              disabled={Boolean(locked)}
              aria-label={t('board.stationSelect.station')}
              className={cn(
                'group/station flex h-7 pointer-coarse:h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors data-[popup-open]:bg-accent',
                !locked && 'hover:bg-accent',
              )}
            />
          }
        >
          <span className="relative flex shrink-0">
            <StationIcon
              share={shareOf(value)}
              color={currentStation?.color}
              className={cn(
                'transition-[filter]',
                !locked && 'group-hover/station:brightness-90',
              )}
            />
            {blocked && (
              <BlockedMark className="absolute -right-1 -bottom-1 size-2.5 rounded-full ring-2 ring-background" />
            )}
          </span>
          <span className="truncate text-foreground">
            {currentStation?.name}
          </span>
          {blocked && (
            <span className="sr-only">{t('board.stationSelect.blocked')}</span>
          )}
          {!locked && (
            <ChevronsUpDown
              className="ml-auto size-3 shrink-0 text-muted-foreground"
              aria-hidden
            />
          )}
        </TooltipTrigger>
        <TooltipContent>
          {locked ? (
            heldUntilResumed(locked, me?.id)
          ) : (
            <ShortcutHint id="task.station">
              {held
                ? t('board.stationSelect.moveToAStationAnd')
                : t('board.stationSelect.moveToAStation')}
            </ShortcutHint>
          )}
        </TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="start" sideOffset={6} className="min-w-52">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(String(next))}
        >
          {shown.map(({ station, move }) => (
            <StationOption
              key={station.id}
              station={station}
              share={shareOf(station.id)}
              hint={stays ?? handMoveHint(move, stations)}
              denied={move.denial !== null}
            />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
