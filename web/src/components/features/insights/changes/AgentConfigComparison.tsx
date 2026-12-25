import type { UseQueryResult } from '@tanstack/react-query';

import { AgentConfigFilters } from '@/components/features/insights/changes/AgentConfigFilters';
import { AgentConfigScatter } from '@/components/features/insights/changes/AgentConfigScatter';
import { AgentConfigTable } from '@/components/features/insights/changes/AgentConfigTable';
import { ReplayedAgentConfigTable } from '@/components/features/insights/changes/ReplayedAgentConfigTable';
import { ReplayedOverlayNote } from '@/components/features/insights/changes/ReplayedOverlayNote';
import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { t } from '@/lib/i18n';
import type { StationNames } from '@/lib/insights';
import {
  type InsightsCandidates,
  stationReplayedPoints,
} from '@/lib/insights-candidates';
import {
  type AgentConfigsNarrowed,
  agentConfigPoints,
  type InsightsAgentConfigs,
  lowerIsBetter,
  type OutcomeMeasure,
  outcomeLabel,
} from '@/lib/insights-changes';
import { nonEmpty } from '@/lib/non-empty';

type AgentConfigComparisonProps = {
  comparison: InsightsAgentConfigs;
  candidates: UseQueryResult<InsightsCandidates>;
  narrowed: AgentConfigsNarrowed;
  measure: OutcomeMeasure;
  names: StationNames;
  onNarrow: (narrowed: AgentConfigsNarrowed) => void;
  onMeasure: (measure: OutcomeMeasure) => void;
};

export function AgentConfigComparison({
  comparison,
  candidates,
  narrowed,
  measure,
  names,
  onNarrow,
  onMeasure,
}: AgentConfigComparisonProps) {
  const harnesses = useHarnesses().data;
  const points = agentConfigPoints(comparison.agentConfigs, measure, harnesses);
  const stationReplayed =
    nonEmpty(narrowed.stationId) && candidates.data
      ? stationReplayedPoints(
          candidates.data,
          narrowed.stationId,
          comparison.currency,
        )
      : null;
  const hiddenFor = lowerIsBetter(measure) ? outcomeLabel(measure) : null;
  const replayed = nonEmpty(hiddenFor) ? [] : (stationReplayed ?? []);
  const scattered =
    comparison.agentConfigs.length > 0 &&
    points.length > 0 &&
    Boolean(comparison.currency);
  const drawn = scattered && replayed.length > 0;

  const filters = (
    <AgentConfigFilters
      narrowed={narrowed}
      measure={measure}
      names={names}
      sizes={comparison.sizes}
      onNarrow={onNarrow}
      onMeasure={onMeasure}
    />
  );

  const notes = (chartShown: boolean) => (
    <div
      data-slot="agent-config-notes"
      className="flex flex-wrap items-start gap-x-8 gap-y-1 border-border border-t pt-2 empty:hidden"
    >
      <ReplayedOverlayNote
        stationId={narrowed.stationId}
        replayed={stationReplayed}
        drawn={chartShown && drawn}
        scattered={scattered}
        hiddenFor={hiddenFor}
        candidates={candidates}
      />
    </div>
  );

  return (
    <InsightsCard
      flat
      title={t('insights.agentConfigComparison.harnessModelEffortAndProfile')}
      description={
        drawn
          ? t('insights.agentConfigComparison.measureAndReplaysAgainstCost', {
              measure: outcomeLabel(measure),
              minRuns: comparison.minRuns,
            })
          : t('insights.agentConfigComparison.measureAgainstCost', {
              measure: outcomeLabel(measure),
              minRuns: comparison.minRuns,
            })
      }
      actions={filters}
      table={
        <>
          <AgentConfigTable
            agentConfigs={comparison.agentConfigs}
            measure={measure}
            harnesses={harnesses}
          />
          {replayed.length > 0 && nonEmpty(comparison.currency) && (
            <ReplayedAgentConfigTable
              points={replayed}
              currency={comparison.currency}
            />
          )}
          {notes(false)}
        </>
      }
    >
      {comparison.agentConfigs.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground text-sm">
          {t('insights.agentConfigComparison.noRunsMatchTheseFilters')}
        </p>
      ) : !scattered || !nonEmpty(comparison.currency) ? (
        <p className="py-6 text-center text-muted-foreground text-sm">
          {t('insights.agentConfigComparison.noPricedRunsToChart')}
        </p>
      ) : (
        <AgentConfigScatter
          points={points}
          replayed={replayed}
          measure={measure}
          currency={comparison.currency}
        />
      )}

      {notes(true)}
    </InsightsCard>
  );
}
