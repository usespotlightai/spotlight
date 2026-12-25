import type { ReactNode } from 'react';

import { SignalRow } from '@/components/features/insights/SignalRow';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { HealthyLine } from '@/components/shared/HealthyLine';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { useInsightsOverview } from '@/hooks/api/useInsightsOverview';
import { t } from '@/lib/i18n';
import {
  type InsightsPeriod,
  type SignalReading,
  WORTH_IMPROVING_HEADINGS,
  WORTH_IMPROVING_SPAN,
} from '@/lib/insights';
import { failed, loading } from '@/lib/query';

type WorthImprovingProps = {
  teamId: string;
  stationId: string;
  period: InsightsPeriod;
  othersOpen: boolean;
  action: ReactNode;
  actionFor: (reading: SignalReading) => ReactNode;
};

export function WorthImproving({
  teamId,
  stationId,
  period,
  othersOpen,
  action,
  actionFor,
}: WorthImprovingProps) {
  const overview = useInsightsOverview(teamId, period);
  const flagged = overview.data?.worthImproving.find(
    (each) => each.stationId === stationId,
  );

  if (loading(overview)) {
    return (
      <div className="-mx-2">
        <NestedTableSkeleton
          label={t('stations.worthImproving.loadingTheStationsSignals')}
          headings={WORTH_IMPROVING_HEADINGS}
          trailing
        />
      </div>
    );
  }

  if (failed(overview)) {
    return (
      <CouldNotLoad
        what={t('stations.worthImproving.theStationsSignals')}
        retrying={overview.isFetching}
        onRetry={() => void overview.refetch()}
        className="py-6"
      />
    );
  }

  if (!flagged || flagged.signals.length === 0) {
    return othersOpen ? (
      <HealthyLine
        title={t('stations.worthImproving.noSignalGotWorse')}
        action={action}
      >
        {t('stations.worthImproving.inTheWorthImprovingSpan', {
          worthImprovingSpan: WORTH_IMPROVING_SPAN,
        })}
      </HealthyLine>
    ) : (
      <HealthyLine action={action}>
        {t('stations.worthImproving.noIssuesInTheWorthImprovingSpan', {
          worthImprovingSpan: WORTH_IMPROVING_SPAN,
        })}
      </HealthyLine>
    );
  }

  return (
    <div className="-mx-2">
      <NestedTable
        label={t('stations.worthImproving.signalsWorthImproving')}
        headings={WORTH_IMPROVING_HEADINGS}
        trailing
      >
        {flagged.signals.map((reading) => (
          <SignalRow
            key={reading.signal}
            reading={reading}
            nested={false}
            action={actionFor(reading)}
          />
        ))}
      </NestedTable>
    </div>
  );
}
