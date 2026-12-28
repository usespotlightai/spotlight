import { ChevronRight, MessageSquarePlus } from 'lucide-react';

import { LayerFilePath } from '@/components/features/changes/LayerFilePath';
import { DiffStat } from '@/components/shared/DiffStat';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { LayerFile } from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

const STATUS: Record<LayerFile['file']['status'], string | null> = {
  added: t('changes.layerFileHeader.status.added'),
  deleted: t('changes.layerFileHeader.status.deleted'),
  renamed: t('changes.layerFileHeader.status.renamed'),
  modified: null,
};

type LayerFileHeaderProps = {
  file: LayerFile['file'];
  tally: { added: number; removed: number };
  open: boolean;
  onToggle: () => void;
  onComment?: () => void;
};

export function LayerFileHeader({
  file,
  tally,
  open,
  onToggle,
  onComment,
}: LayerFileHeaderProps) {
  const status = STATUS[file.status];

  return (
    <div
      className={cn(
        'flex items-center border-border bg-card transition-colors hover:bg-muted/40',
        open && 'border-b-[0.5px]',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
        <LayerFilePath path={file.path} />

        {nonEmpty(file.previousPath) ? (
          <span
            title={file.previousPath}
            className="min-w-20 flex-1 truncate text-faint"
          >
            {t('changes.layerFileHeader.status.renamedFrom', {
              path: file.previousPath,
            })}
          </span>
        ) : (
          nonEmpty(status) && (
            <span className="shrink-0 text-faint">{status}</span>
          )
        )}
      </button>

      <div className="flex shrink-0 items-center gap-1 pr-3">
        {onComment && (
          <Tooltip>
            <TooltipTrigger
              iconOnly
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('changes.layerFileHeader.comment')}
                  className="relative text-muted-foreground"
                  onClick={onComment}
                />
              }
            >
              <MessageSquarePlus aria-hidden />
            </TooltipTrigger>
            <TooltipContent>
              {t('changes.layerFileHeader.comment')}
            </TooltipContent>
          </Tooltip>
        )}

        <DiffStat
          added={tally.added}
          removed={tally.removed}
          className="h-6 text-xs leading-none"
        />
      </div>
    </div>
  );
}
