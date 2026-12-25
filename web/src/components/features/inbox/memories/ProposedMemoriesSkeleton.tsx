import { DecisionCardSkeleton } from '@/components/shared/skeleton/DecisionCardSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';

export function ProposedMemoriesSkeleton() {
  return (
    <LoadingStatus
      label={t('inbox.proposedMemoriesSkeleton.loadingTheMemoriesThisRun')}
      className="flex flex-col gap-3"
    >
      <SkeletonLine className="w-64 py-0.5 text-xs" />

      <DecisionCardSkeleton
        title={'w-32'}
        sentence={['w-96 max-w-full']}
        block
        buttons={['w-18', 'w-20']}
      />
    </LoadingStatus>
  );
}
