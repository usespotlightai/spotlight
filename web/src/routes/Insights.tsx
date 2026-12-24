import { useParams, useSearchParams } from 'react-router';

import { InsightsPeriodPicker } from '@/components/features/insights/InsightsPeriodPicker';
import { InsightsReadAt } from '@/components/features/insights/InsightsReadAt';
import { TeamInsights } from '@/components/features/insights/TeamInsights';
import { TracesFilters } from '@/components/features/insights/TracesFilters';
import { TeamSectionPage } from '@/components/features/team/TeamSectionPage';
import { insightsCrumbs, viewOf } from '@/lib/insights';
import { nonEmpty } from '@/lib/non-empty';

export function Insights() {
  const { slug, teamId } = useParams();
  const [params] = useSearchParams();
  const view = viewOf(params);

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  return (
    <TeamSectionPage
      section="insights"
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {view.tab === 'traces' && (
            <div className="hidden @2xl/pane:contents">
              <TracesFilters teamId={teamId} />
            </div>
          )}
          <InsightsReadAt teamId={teamId} view={view} />
          {view.tab !== 'patterns' && <InsightsPeriodPicker teamId={teamId} />}
        </div>
      }
      bordered={false}
      crumbs={insightsCrumbs(view)}
    >
      <TeamInsights slug={slug} teamId={teamId} />
    </TeamSectionPage>
  );
}
