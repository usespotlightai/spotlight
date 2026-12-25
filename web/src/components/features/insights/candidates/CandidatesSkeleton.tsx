import { ChartTableSwitch } from '@/components/features/insights/ChartTableSwitch';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import {
  CANDIDATES_NOTE,
  candidateHeadings,
  MIN_GAIN_EXTENT,
} from '@/lib/insights-candidates';
import { ignore } from '@/lib/utils';

export function CandidatesSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.candidatesSkeleton.loadingTheCandidates')}
    >
      <InsightsCardSkeleton
        flat
        title={t('insights.candidatesSkeleton.replayedCandidates')}
        description={CANDIDATES_NOTE}
        actions={
          <div inert>
            <ChartTableSwitch tabled onTabled={ignore} />
          </div>
        }
      >
        <NestedTableSkeleton
          label={t('insights.candidatesSkeleton.loadingTheReplayedCandidates')}
          headings={candidateHeadings(false, MIN_GAIN_EXTENT)}
          rows={3}
          trailing
        />
      </InsightsCardSkeleton>
    </LoadingStatus>
  );
}
