import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { CutMemories } from '@/components/features/insights/memory/CutMemories';
import { ForgottenMemories } from '@/components/features/insights/memory/ForgottenMemories';
import { MemoryComparison } from '@/components/features/insights/memory/MemoryComparison';
import { MemorySkeleton } from '@/components/features/insights/memory/MemorySkeleton';
import { NoMemories } from '@/components/features/insights/memory/NoMemories';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { useInsightsMemory } from '@/hooks/api/useInsightsMemory';
import { t } from '@/lib/i18n';
import type { InsightsPeriod } from '@/lib/insights';
import {
  MEMORY_COMPARISON_NOTE,
  MEMORY_COMPARISON_TITLE,
  memoryTiles,
  usedNoMemory,
} from '@/lib/insights-memory';
import { failed, loading } from '@/lib/query';

type MemoryTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
};

export function MemoryTab({ slug, teamId, period }: MemoryTabProps) {
  const memory = useInsightsMemory(teamId, period);

  if (loading(memory)) {
    return <MemorySkeleton />;
  }

  if (failed(memory) || !memory.data) {
    return (
      <InsightsFailed
        what={t('insights.memoryTab.loadErrorSubject')}
        query={memory}
      />
    );
  }

  const read = memory.data;

  if (usedNoMemory(read)) {
    return <NoMemories slug={slug} teamId={teamId} />;
  }

  return (
    <div className={OVERVIEW_LAYOUT}>
      <InsightsTiles label={t('insights.memoryTab.memoryUse')}>
        {memoryTiles(read).map((tile) => (
          <InsightsTile
            key={tile.id}
            label={tile.label}
            value={tile.value}
            detail={tile.detail}
          />
        ))}
      </InsightsTiles>

      <InsightsCard
        flat
        tableOnly
        title={MEMORY_COMPARISON_TITLE}
        description={MEMORY_COMPARISON_NOTE}
      >
        <MemoryComparison
          runs={{
            without: read.withoutMemories.runs,
            with: read.withMemories.runs,
          }}
          verdicts={read.verdicts}
        />
      </InsightsCard>

      <CutMemories slug={slug} teamId={teamId} memory={read} />

      <ForgottenMemories forgotten={read.forgotten} />
    </div>
  );
}
