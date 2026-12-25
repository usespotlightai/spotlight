import { X } from 'lucide-react';

import { StationIcon } from '@/components/features/board/column/StationIcon';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { stationShare } from '@/lib/station';
import { type LinkedTask, linkedTaskTitle, taskPath } from '@/lib/task';
import { cn } from '@/lib/utils';

const ROW =
  'flex h-7 pointer-coarse:h-10 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors';

type LinkedTaskRowProps = {
  slug?: string;
  linked: LinkedTask;
  onRemove?: () => void;
};

export function LinkedTaskRow({ slug, linked, onRemove }: LinkedTaskRowProps) {
  const title = linkedTaskTitle(linked);
  const removable = onRemove !== undefined;
  const lead = linked.station ? (
    <StationIcon
      share={stationShare(linked.station.position, linked.station.count)}
      color={linked.station.color}
    />
  ) : (
    <StationIcon share={0} className="text-muted-foreground" />
  );

  return (
    <div className="group/linked relative flex">
      {nonEmpty(slug) && linked.title !== null ? (
        <TrailLink
          to={taskPath(slug, linked.teamId, linked.id)}
          className={cn(
            ROW,
            'hover:bg-accent focus-visible:bg-accent',
            removable && 'pr-9',
          )}
        >
          {lead}
          <span className="truncate text-foreground">{title}</span>
        </TrailLink>
      ) : (
        <p className={cn(ROW, 'text-muted-foreground', removable && 'pr-9')}>
          {lead}
          <span className="truncate">{title}</span>
        </p>
      )}

      {removable && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('board.linkedTaskRow.removeBlockerTitle', { title })}
          onClick={onRemove}
          className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/linked:opacity-100 pointer-coarse:opacity-100"
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}
