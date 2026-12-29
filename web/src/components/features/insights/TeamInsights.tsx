import { useSearchParams } from 'react-router';

import { BeforeAfterHost } from '@/components/features/insights/changes/BeforeAfterHost';
import { CostTab } from '@/components/features/insights/CostTab';
import { EveryStationView } from '@/components/features/insights/EveryStationView';
import { InsightsNotSaved } from '@/components/features/insights/InsightsNotSaved';
import { InsightsTabs } from '@/components/features/insights/InsightsTabs';
import { OverviewTab } from '@/components/features/insights/OverviewTab';
import { PeopleTab } from '@/components/features/insights/PeopleTab';
import { ProductivityTab } from '@/components/features/insights/ProductivityTab';
import { ToolsAndSkillsTab } from '@/components/features/insights/ToolsAndSkillsTab';
import { TracesFilters } from '@/components/features/insights/TracesFilters';
import { PatternPanelHost } from '@/components/features/maintenance/PatternPanelHost';
import { PatternsTab } from '@/components/features/maintenance/PatternsTab';
import { TraceList } from '@/components/features/trace/list/TraceList';
import { useLines } from '@/hooks/api/useLines';
import { useOfflineInsights } from '@/hooks/api/useOfflineInsights';
import {
  type InsightsView,
  paramsOf,
  stationNamesOf,
  viewOf,
} from '@/lib/insights';

const MAIN = 'flex w-full flex-1 flex-col gap-3 px-3 pt-3 pb-6';

type TeamInsightsProps = {
  slug: string;
  teamId: string;
};

export function TeamInsights({ slug, teamId }: TeamInsightsProps) {
  const [params, setParams] = useSearchParams();
  const view = viewOf(params);
  const lines = useLines(teamId).data ?? [];
  const names = stationNamesOf(lines);
  const offline = useOfflineInsights(teamId, view);
  const shared = { slug, teamId, period: view.period, names };
  const onView = (next: InsightsView) =>
    setParams(paramsOf(next), { replace: true });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <InsightsTabs slug={slug} teamId={teamId} view={view} />

      {offline?.readAt === null ? (
        <InsightsNotSaved />
      ) : view.tab === 'traces' ? (
        <TraceList
          key={JSON.stringify(view.filter)}
          slug={slug}
          teamId={teamId}
          range={view.period}
          filter={view.filter}
          filters={<TracesFilters teamId={teamId} />}
          onEveryTrace={() => onView({ ...view, filter: {} })}
        />
      ) : view.tab === 'patterns' ? (
        <PatternPanelHost slug={slug} teamId={teamId}>
          <div className={MAIN}>
            <PatternsTab slug={slug} teamId={teamId} />
          </div>
        </PatternPanelHost>
      ) : (
        <BeforeAfterHost
          slug={slug}
          teamId={teamId}
          period={view.period}
          names={names}
        >
          <div className={MAIN}>
            {view.tab === 'overview' && <OverviewTab {...shared} />}
            {view.tab === 'cost' && <CostTab {...shared} />}
            {view.tab === 'people' && (
              <PeopleTab slug={slug} teamId={teamId} period={view.period} />
            )}
            {view.tab === 'productivity' && (
              <ProductivityTab
                slug={slug}
                teamId={teamId}
                view={view}
                names={names}
                onView={onView}
              />
            )}
            {view.tab === 'stations' && <EveryStationView {...shared} />}
            {view.tab === 'tools' && <ToolsAndSkillsTab {...shared} />}
          </div>
        </BeforeAfterHost>
      )}
    </div>
  );
}
