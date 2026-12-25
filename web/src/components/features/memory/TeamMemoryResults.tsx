import type { UseQueryResult } from '@tanstack/react-query';
import { Spool } from 'lucide-react';
import { useState } from 'react';

import { TeamMemoryRow } from '@/components/features/memory/TeamMemoryRow';
import { TeamMemorySkeleton } from '@/components/features/memory/TeamMemorySkeleton';
import { TeamMemoryTable } from '@/components/features/memory/TeamMemoryTable';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { TerraformResourceLink } from '@/components/shared/TerraformResourceLink';
import { Translated } from '@/components/shared/Translated';
import type { LineResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { type Memory, type MemoryFilter, narrowed } from '@/lib/memory';
import { failed, loading } from '@/lib/query';

type TeamMemoryResultsProps = {
  filter: MemoryFilter;
  opened: string | null;
  lines: UseQueryResult<LineResponseDto[]>;
  memories: UseQueryResult<Memory[]>;
};

export function TeamMemoryResults({
  filter,
  opened,
  lines,
  memories,
}: TeamMemoryResultsProps) {
  const listed = memories.data ?? [];
  const known = lines.data ?? [];
  const [openKey, setOpenKey] = useState(opened);
  const [followed, setFollowed] = useState(opened);

  if (opened !== followed) {
    setFollowed(opened);
    setOpenKey(opened);
  }

  if (failed(memories) || failed(lines)) {
    return (
      <Notice>
        <CouldNotLoad
          what={t('memory.teamMemoryResults.theTeamsMemory')}
          retrying={memories.isFetching || lines.isFetching}
          onRetry={() => {
            for (const query of [memories, lines]) {
              if (failed(query)) {
                void query.refetch();
              }
            }
          }}
        />
      </Notice>
    );
  }

  if (loading(memories) || loading(lines)) {
    return <TeamMemorySkeleton />;
  }

  if (listed.length === 0 && !narrowed(filter)) {
    return (
      <Notice>
        <EmptyState
          icon={Spool}
          title={t('memory.teamMemoryResults.noMemoriesYet')}
        >
          <Translated
            message="memory.teamMemoryResults.defineInTerraform"
            parts={{ resource: <TerraformResourceLink resource="memories" /> }}
          />
        </EmptyState>
      </Notice>
    );
  }

  if (listed.length === 0) {
    return (
      <Notice>
        <p className="text-muted-foreground text-sm">
          {t('memory.teamMemoryResults.noMemoriesMatch')}
        </p>
      </Notice>
    );
  }

  return (
    <TeamMemoryTable>
      {listed.map((memory) => (
        <TeamMemoryRow
          key={memory.key}
          memory={memory}
          lines={known}
          open={memory.key === openKey}
          onOpenChange={(open) =>
            setOpenKey((was) =>
              open ? memory.key : was === memory.key ? null : was,
            )
          }
        />
      ))}
    </TeamMemoryTable>
  );
}
