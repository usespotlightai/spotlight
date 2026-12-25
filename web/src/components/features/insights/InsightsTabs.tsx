import { TabLinks } from '@/components/shared/TabLinks';
import { usePrefetchInsightsTab } from '@/hooks/api/usePrefetchInsightsTab';
import { t } from '@/lib/i18n';
import { INSIGHTS_TABS, type InsightsView, insightsPath } from '@/lib/insights';

type InsightsTabsProps = {
  slug: string;
  teamId: string;
  view: InsightsView;
};

export function InsightsTabs({ slug, teamId, view }: InsightsTabsProps) {
  const prefetch = usePrefetchInsightsTab(teamId, view.period);

  return (
    <TabLinks
      label={t('insights.insightsTabs.insights')}
      current={view.tab}
      className="border-border border-b px-1"
      onIntent={prefetch}
      tabs={INSIGHTS_TABS.map((tab) => ({
        id: tab.id,
        label: tab.label,
        to: insightsPath(slug, teamId, {
          tab: tab.id,
          period: view.period,
          filter: {},
          page: 1,
        }),
      }))}
    />
  );
}
