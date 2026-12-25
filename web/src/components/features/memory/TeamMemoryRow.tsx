import {
  MEMORY_COLUMNS,
  MEMORY_DETAIL_CELL,
} from '@/components/features/memory/columns';
import { GitHubFileLink } from '@/components/features/memory/GitHubFileLink';
import { MemoryCellLabel } from '@/components/features/memory/MemoryCellLabel';
import { MemoryDetailCell } from '@/components/features/memory/MemoryDetailCell';
import { MemoryPlace } from '@/components/features/memory/MemoryPlace';
import { MemoryRow } from '@/components/features/memory/MemoryRow';
import type { LineResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { type Memory, memoryFileUrl, placeTreeOf } from '@/lib/memory';
import { cn } from '@/lib/utils';

type TeamMemoryRowProps = {
  memory: Memory;
  lines: readonly LineResponseDto[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function TeamMemoryRow({
  memory,
  lines,
  open,
  onOpenChange,
}: TeamMemoryRowProps) {
  const edit = memoryFileUrl(memory, 'edit');

  return (
    <MemoryRow
      body={memory.body}
      memoryKey={memory.key}
      columns={MEMORY_COLUMNS}
      open={open}
      onOpenChange={onOpenChange}
      footer={
        edit === null ? undefined : (
          <GitHubFileLink href={edit}>
            {t('memory.teamMemoryRow.editOnGitHub')}
          </GitHubFileLink>
        )
      }
    >
      {(expanded) => (
        <>
          <span
            className={cn(
              'relative z-10 flex min-w-0 flex-col group-data-clamped/row:pointer-events-none',
              MEMORY_DETAIL_CELL,
            )}
          >
            <MemoryCellLabel>
              {t('memory.teamMemoryRow.appliesTo')}
            </MemoryCellLabel>
            <MemoryPlace tree={placeTreeOf(memory, lines)} open={expanded} />
          </span>

          <MemoryDetailCell label={t('memory.teamMemoryRow.since')}>
            <time dateTime={memory.stoodFrom} className="truncate">
              {formatDate(new Date(memory.stoodFrom), {
                month: 'short',
                day: 'numeric',
              })}
            </time>
          </MemoryDetailCell>

          <MemoryDetailCell label={t('memory.teamMemoryRow.runs')} numeric>
            <span className="truncate">{memory.runs}</span>
          </MemoryDetailCell>
        </>
      )}
    </MemoryRow>
  );
}
