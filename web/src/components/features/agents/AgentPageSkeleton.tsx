import {
  DETAILS_PANE,
  PANEL_ROOM,
} from '@/components/features/agents/agent-panel';
import { AgentConversationSkeleton } from '@/components/features/agents/AgentConversationSkeleton';
import { PANE_CARD } from '@/components/shared/pane-card';
import { CrumbSeparator } from '@/components/shared/skeleton/CrumbSeparator';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { DETAILS_COLLAPSED_KEY } from '@/hooks/useAgentPane';
import { usePaneWidth } from '@/hooks/usePaneWidth';
import { useStoredState } from '@/hooks/useStoredState';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function AgentPageSkeleton() {
  const [collapsed] = useStoredState(DETAILS_COLLAPSED_KEY, 'false');
  const { width } = usePaneWidth(DETAILS_PANE);

  return (
    <LoadingStatus
      label={t('agents.agentPageSkeleton.loading')}
      className="flex min-h-0 flex-1 flex-col"
    >
      <PageHeader
        title={
          <>
            <Skeleton className="size-6 rounded" />
            <SkeletonLine className="w-20" />
            <CrumbSeparator />
            <SkeletonLine className="w-16" />
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        <AgentConversationSkeleton />

        <div
          style={{ width }}
          className={cn(
            PANEL_ROOM,
            'hidden shrink-0',
            collapsed !== 'true' && '@4xl/pane:flex',
          )}
        >
          <div className={cn(PANE_CARD, 'flex-1 items-center gap-3 px-5 pt-5')}>
            <Skeleton className="size-20 rounded-full" />
            <SkeletonLine className="w-20" />
            <SkeletonLine className="w-40 text-sm" />
            <Skeleton className="h-6 w-32 rounded-full" />
          </div>
        </div>
      </div>
    </LoadingStatus>
  );
}
