import { CircleDashed, FileDiff } from 'lucide-react';

import { StackWaitText } from '@/components/features/changes/StackWaitText';
import { DiffStat } from '@/components/shared/DiffStat';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import type { StackWait } from '@/lib/stack-wait';

type ChangesRowProps = {
  to: string;
  generating: boolean;
  added: number;
  removed: number;
  waitsFor: StackWait | null;
};

export function ChangesRow({
  to,
  generating,
  added,
  removed,
  waitsFor,
}: ChangesRowProps) {
  const Icon = generating ? CircleDashed : FileDiff;

  return (
    <div className="flex flex-col">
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

      {waitsFor !== null && (
        <p className="px-2 pb-1 pl-8 text-muted-foreground text-xs">
          <StackWaitText wait={waitsFor} />
        </p>
      )}
    </div>
  );
}
