import { useState } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { CUT_MEMORY_COLUMNS } from '@/components/features/memory/columns';
import { MemoryDetailCell } from '@/components/features/memory/MemoryDetailCell';
import { MemoryList } from '@/components/features/memory/MemoryList';
import { MemoryRow } from '@/components/features/memory/MemoryRow';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import { formatCount } from '@/lib/insights';
import {
  CUT_DETAILS,
  type CutMemory,
  cutNote,
  type InsightsMemory,
} from '@/lib/insights-memory';
import { memoryPath } from '@/lib/memory';

type CutMemoriesProps = {
  slug: string;
  teamId: string;
  memory: InsightsMemory;
};

export function CutMemories({ slug, teamId, memory }: CutMemoriesProps) {
  const cut: readonly CutMemory[] = memory.cutThenRead;
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <InsightsCard
      flat
      tableOnly={cut.length > 0}
      title={t('insights.cutMemories.cutThenRead')}
      description={cutNote(memory)}
    >
      {cut.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t('insights.cutMemories.noRunReadAMemory')}
        </p>
      ) : (
        <MemoryList
          label={t('insights.cutMemories.memoriesCutThenRead')}
          columns={CUT_MEMORY_COLUMNS}
          details={CUT_DETAILS}
        >
          {cut.map((each) => (
            <MemoryRow
              key={each.revisionId}
              body={each.body}
              memoryKey={each.key}
              columns={CUT_MEMORY_COLUMNS}
              open={each.revisionId === openId}
              onOpenChange={(open) =>
                setOpenId((was) =>
                  open ? each.revisionId : was === each.revisionId ? null : was,
                )
              }
              footer={
                <TrailLink
                  to={memoryPath(slug, teamId, each.key)}
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {t('insights.cutMemories.openInMemory')}
                </TrailLink>
              }
            >
              {() => (
                <MemoryDetailCell
                  label={t('insights.cutMemories.runs')}
                  numeric
                >
                  <span className="truncate">{formatCount(each.runs)}</span>
                </MemoryDetailCell>
              )}
            </MemoryRow>
          ))}
        </MemoryList>
      )}
    </InsightsCard>
  );
}
