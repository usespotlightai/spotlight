import { CircleDashed, FileDiff } from 'lucide-react';

import { DiffStat } from '@/components/shared/DiffStat';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';

type ChangesRowProps = {
  to: string;
  generating: boolean;
  added: number;
  removed: number;
};

export function ChangesRow({
  to,
  generating,
  added,
  removed,
}: ChangesRowProps) {
  const Icon = generating ? CircleDashed : FileDiff;

  return (
    <TrailLink
      to={to}
      className="flex h-7 pointer-coarse:h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/70"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />

      <span className="truncate text-foreground">
        {t('changes.changesRow.changes')}
      </span>

      <DiffStat added={added} removed={removed} className="ml-auto text-xs" />
    </TrailLink>
  );
}
