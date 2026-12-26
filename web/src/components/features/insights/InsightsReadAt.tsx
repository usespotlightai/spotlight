import { useOfflineInsights } from '@/hooks/api/useOfflineInsights';
import { t } from '@/lib/i18n';
import type { InsightsView } from '@/lib/insights';
import { since } from '@/lib/since';

type InsightsReadAtProps = {
  teamId: string;
  view: InsightsView;
};

export function InsightsReadAt({ teamId, view }: InsightsReadAtProps) {
  const readAt = useOfflineInsights(teamId, view)?.readAt ?? null;

  return (
    readAt !== null && (
      <span className="whitespace-nowrap text-muted-foreground text-xs">
        {t('insights.insightsReadAt.updatedAt', {
          at: since(new Date(readAt).toISOString()),
        })}
      </span>
    )
  );
}
