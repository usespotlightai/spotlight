import { AgentColumns } from '@/components/features/agents/AgentColumns';
import { AGENT_COLUMNS, WIDE_CELL } from '@/components/features/agents/columns';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function AgentsPageSkeleton() {
  return (
    <>
      <PageHeader
        title={
          <Breadcrumbs segments={[{ label: t('agents.agentNav.title') }]} />
        }
      />

      <LoadingStatus
        label={t('agents.agentsPage.loading')}
        className="px-1.5 pt-2 pb-1.5"
      >
        <AgentColumns />

        {['w-12', 'w-10', 'w-14'].map((name) => (
          <div
            key={name}
            className={cn(
              'grid min-h-11 items-center gap-3 px-3 py-1.5 text-sm',
              AGENT_COLUMNS,
            )}
          >
            <span className="flex items-center gap-2.5">
              <Skeleton className="size-7 rounded-full" />
              <SkeletonLine className={name} />
            </span>
            <SkeletonLine className={cn('w-32', WIDE_CELL)} />
            <SkeletonLine className="w-12" />
            <SkeletonLine className={cn('w-16', WIDE_CELL)} />
          </div>
        ))}
      </LoadingStatus>
    </>
  );
}
