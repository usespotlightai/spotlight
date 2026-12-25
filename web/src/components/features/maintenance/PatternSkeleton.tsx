import { FactRow } from '@/components/shared/FactRow';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';

export function PatternSkeleton({ titled }: { titled: boolean }) {
  return (
    <LoadingStatus
      label={t('maintenance.patternSkeleton.loadingThePattern')}
      className="flex flex-col gap-6"
    >
      {titled && <SkeletonLine className="w-72 text-base leading-6" />}
      <FactRow wide>
        <SkeletonLine className="w-16 text-sm leading-6" />
        <SkeletonLine className="w-36 text-sm leading-6" />
      </FactRow>
      <div className="flex flex-col gap-1">
        <SkeletonLine className="w-32 font-medium text-sm leading-5" />
        {['w-64', 'w-48'].map((width) => (
          <FactRow key={width} wide>
            <SkeletonLine className="w-20 text-sm leading-6" />
            <SkeletonLine className={`${width} text-sm leading-6`} />
          </FactRow>
        ))}
      </div>
      <SkeletonLine className="w-24 font-medium text-sm leading-5" />
    </LoadingStatus>
  );
}
