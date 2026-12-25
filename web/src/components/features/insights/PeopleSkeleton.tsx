import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import {
  OVERVIEW_LAYOUT,
  TILE_ROW,
} from '@/components/features/insights/overview-layout';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import { PEOPLE_HEADINGS } from '@/lib/insights';
import type { TileBones } from '@/lib/insights-tiles';

const LOAD: readonly TileBones[] = [
  {
    label: t('insights.peopleSkeleton.conversationsPerTask'),
    delta: true,
    detail: true,
  },
  {
    label: t('insights.peopleSkeleton.timeToAnswer'),
    delta: true,
    detail: true,
  },
  {
    label: t('insights.peopleSkeleton.sentBackRate'),
    delta: true,
    detail: true,
  },
  { label: t('insights.peopleSkeleton.dismissed'), delta: true },
];

export function PeopleSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.peopleSkeleton.loadingThePeople')}
      className={OVERVIEW_LAYOUT}
    >
      <InsightsSection title={t('insights.peopleSkeleton.whatTheWorkAsksOf')}>
        <InsightsTilesSkeleton
          label={t('insights.peopleSkeleton.humanLoad')}
          tiles={LOAD}
          className={TILE_ROW}
        />
      </InsightsSection>

      <InsightsSection title={t('insights.peopleSkeleton.whoIsUsingSpotlight')}>
        <NestedTableSkeleton
          label={t('insights.peopleSkeleton.loadingWhatEachPersonDid')}
          headings={PEOPLE_HEADINGS}
          compact
        />
      </InsightsSection>
    </LoadingStatus>
  );
}
