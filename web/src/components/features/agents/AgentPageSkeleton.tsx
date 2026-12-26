import {
  DETAILS_PANE,
  PANEL_ROOM,
} from '@/components/features/agents/agent-panel';
import { ChatInputSkeleton } from '@/components/shared/chat-input/ChatInputSkeleton';
import { ComposerFooter } from '@/components/shared/ComposerFooter';
import { PANE_CARD } from '@/components/shared/pane-card';
import { CrumbSeparator } from '@/components/shared/skeleton/CrumbSeparator';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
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
        <div className="flex min-w-0 flex-1 flex-col">
          <div className={cn(THREAD_COLUMN, 'flex flex-1 flex-col gap-6')}>
            <SkeletonLine className="w-28 self-center text-xs" />
            <Skeleton className="-mx-3 h-[42px] rounded-xl" />
            <div className="flex flex-col gap-1.5">
              <div className="flex h-6 items-center gap-2">
                <Skeleton className="size-6 rounded-full" />
                <SkeletonLine className="w-24 text-sm" />
              </div>
              <SkeletonLine className="w-4/5 text-sm leading-6" />
              <SkeletonLine className="w-3/5 text-sm leading-6" />
            </div>
          </div>

          <ComposerFooter>
            <ChatInputSkeleton
              plain
              placeholder={t('agents.agentPageSkeleton.placeholder')}
            />
          </ComposerFooter>
        </div>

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
