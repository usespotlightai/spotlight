import { useOfflineInsights } from '@/hooks/api/useOfflineInsights';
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
        Updated {since(new Date(readAt).toISOString())}
      </span>
    )
  );
}
