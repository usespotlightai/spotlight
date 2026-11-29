import { useMemo } from 'react';

import { DiffStat } from '@/components/shared/DiffStat';
import { type FileChange, fileName, tallyFile } from '@/lib/changes';
import { useRunSidePanel } from '@/lib/run-side-panel';
import { cn } from '@/lib/utils';

export function RunChangeFile({ file }: { file: FileChange }) {
  const { selected, open, close } = useRunSidePanel();
  const { added, removed } = useMemo(() => tallyFile(file), [file]);

  const active = selected?.path === file.path;

  return (
    <li>
      <button
        type="button"
        onClick={() => (active ? close() : open(file))}
        aria-pressed={active}
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs leading-6 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70',
          active && 'bg-accent',
        )}
      >
        <span className="min-w-0 flex-1 truncate text-foreground">
          {fileName(file.path)}
        </span>

        <DiffStat added={added} removed={removed} />
      </button>
    </li>
  );
}
