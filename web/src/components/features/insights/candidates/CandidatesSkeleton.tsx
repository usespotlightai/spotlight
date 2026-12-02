import { ChartTableSwitch } from '@/components/features/insights/ChartTableSwitch';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import {
  CANDIDATES_NOTE,
  candidateHeadings,
  MIN_GAIN_EXTENT,
} from '@/lib/insights-candidates';
import { ignore } from '@/lib/utils';

export function CandidatesSkeleton() {
  return (
    <LoadingStatus label="Loading the candidates">
      <InsightsCardSkeleton
        flat
        title="Replayed candidates"
        description={CANDIDATES_NOTE}
        actions={
          <div inert>
            <ChartTableSwitch tabled onTabled={ignore} />
          </div>
        }
      >
        <NestedTableSkeleton
          label="Loading the replayed candidates"
          headings={candidateHeadings(false, MIN_GAIN_EXTENT)}
          rows={3}
          trailing
        />
      </InsightsCardSkeleton>
    </LoadingStatus>
  );
}
