import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { NoPullRequests } from '@/components/features/insights/pull-requests/NoPullRequests';
import { ShippingPanels } from '@/components/features/insights/shipping/ShippingPanels';
import { ShippingSkeleton } from '@/components/features/insights/shipping/ShippingSkeleton';
import { useInsightsShipping } from '@/hooks/api/useInsightsShipping';
import { t } from '@/lib/i18n';
import type { InsightsPeriod, StationNames } from '@/lib/insights';
import { shippingOf } from '@/lib/insights-shipping';
import { failed, loading } from '@/lib/query';

type ShippingTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
};

const FIRST_SECTION = t('insights.shippingTab.whatTheAgentsShip');

export function ShippingTab({ slug, teamId, period, names }: ShippingTabProps) {
  const insights = useInsightsShipping(teamId, period);

  if (loading(insights)) {
    return <ShippingSkeleton />;
  }

  if (failed(insights) || !insights.data) {
    return (
      <InsightsSection title={FIRST_SECTION}>
        <InsightsFailed
          what={t('insights.shippingTab.whatTheAgentsShip')}
          query={insights}
        />
      </InsightsSection>
    );
  }

  if (!insights.data.shippedAny) {
    return (
      <InsightsSection title={FIRST_SECTION}>
        <NoPullRequests slug={slug} teamId={teamId} />
      </InsightsSection>
    );
  }

  return <ShippingPanels shipping={shippingOf(insights.data, names)} />;
}
