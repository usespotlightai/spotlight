import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';

const ROWS = 3;

export function ConfigChangeOutcomeSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.configChangeOutcomeSkeleton.loadingTheOutcome')}
      className="flex flex-col gap-2"
    >
      {Array.from({ length: ROWS }, (_, at) => (
        <SkeletonLine key={at} className="w-full text-xs" />
      ))}
    </LoadingStatus>
  );
}
