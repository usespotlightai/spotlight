import type { ReactNode } from 'react';

import { ConfigChangeOutcomeSkeleton } from '@/components/features/insights/changes/ConfigChangeOutcomeSkeleton';
import { ConfigChangeOutcomeView } from '@/components/features/insights/changes/ConfigChangeOutcomeView';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { InfoTooltip } from '@/components/shared/InfoTooltip';
import { useConfigChangeOutcomes } from '@/hooks/api/useConfigChangeOutcomes';
import { OUTCOME_NOTE, outcomeOfChange } from '@/lib/config-change-outcomes';
import { t } from '@/lib/i18n';
import type { InsightsPeriod } from '@/lib/insights';
import type { ChangeAt } from '@/lib/insights-changes';
import { failed, loading } from '@/lib/query';

type ConfigChangeOutcomeSectionProps = {
  teamId: string;
  period: InsightsPeriod;
  change: ChangeAt;
};

export function ConfigChangeOutcomeSection({
  teamId,
  period,
  change,
}: ConfigChangeOutcomeSectionProps) {
  const outcomes = useConfigChangeOutcomes(teamId, period);
  let shown: ReactNode;

  if (loading(outcomes)) {
    shown = <ConfigChangeOutcomeSkeleton />;
  } else if (failed(outcomes) || !outcomes.data) {
    shown = (
      <CouldNotLoad
        what={t('insights.configChangeOutcomeSection.loadErrorSubject')}
        retrying={outcomes.isFetching}
        onRetry={() => void outcomes.refetch()}
        className="items-start"
      />
    );
  } else {
    shown = (
      <ConfigChangeOutcomeView
        outcome={outcomeOfChange(outcomes.data, change)}
      />
    );
  }

  return (
    <section className="flex flex-col gap-1">
      <h3 className="flex items-center gap-1.5 font-medium text-foreground text-sm">
        {t('insights.configChangeOutcomeSection.title')}
        <InfoTooltip tooltip={OUTCOME_NOTE} />
      </h3>
      {shown}
    </section>
  );
}
