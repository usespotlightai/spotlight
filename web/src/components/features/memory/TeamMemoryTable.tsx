import type { ReactNode } from 'react';

import { MEMORY_COLUMNS } from '@/components/features/memory/columns';
import { MemoryList } from '@/components/features/memory/MemoryList';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';
import { TEAM_MEMORY_DETAILS } from '@/lib/memory';

export function TeamMemoryTable({ children }: { children: ReactNode }) {
  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="min-h-full px-1.5 pt-2 pb-1.5"
    >
      <MemoryList
        label={t('memory.teamMemoryTable.memories')}
        columns={MEMORY_COLUMNS}
        details={TEAM_MEMORY_DETAILS}
      >
        {children}
      </MemoryList>
    </ScrollArea>
  );
}
