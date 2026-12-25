import { useState } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { FORGOTTEN_MEMORY_COLUMNS } from '@/components/features/memory/columns';
import { MemoryDetailCell } from '@/components/features/memory/MemoryDetailCell';
import { MemoryList } from '@/components/features/memory/MemoryList';
import { MemoryRow } from '@/components/features/memory/MemoryRow';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  FORGOTTEN_DETAILS,
  FORGOTTEN_NOTE,
  type ForgottenMemory,
} from '@/lib/insights-memory';

type ForgottenMemoriesProps = {
  forgotten: readonly ForgottenMemory[];
};

export function ForgottenMemories({ forgotten }: ForgottenMemoriesProps) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <InsightsCard
      flat
      tableOnly={forgotten.length > 0}
      title={t('insights.forgottenMemories.forgotten')}
      description={FORGOTTEN_NOTE}
    >
      {forgotten.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t('insights.forgottenMemories.noMemoryForgottenInThis')}
        </p>
      ) : (
        <MemoryList
          label={t('insights.forgottenMemories.memoriesForgotten')}
          columns={FORGOTTEN_MEMORY_COLUMNS}
          details={FORGOTTEN_DETAILS}
        >
          {forgotten.map((memory) => (
            <MemoryRow
              key={memory.revisionId}
              body={memory.body}
              memoryKey={memory.key}
              columns={FORGOTTEN_MEMORY_COLUMNS}
              open={memory.revisionId === openId}
              onOpenChange={(open) =>
                setOpenId((was) =>
                  open
                    ? memory.revisionId
                    : was === memory.revisionId
                      ? null
                      : was,
                )
              }
            >
              {() => (
                <>
                  <MemoryDetailCell
                    label={t('insights.forgottenMemories.reason')}
                  >
                    <span className="group-data-clamped/row:truncate">
                      {memory.reason}
                    </span>
                  </MemoryDetailCell>
                  <MemoryDetailCell
                    label={t('insights.forgottenMemories.forgotten')}
                  >
                    <span className="truncate">
                      {formatDay(memory.at.slice(0, 10))}
                    </span>
                  </MemoryDetailCell>
                </>
              )}
            </MemoryRow>
          ))}
        </MemoryList>
      )}
    </InsightsCard>
  );
}
