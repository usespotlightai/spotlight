import { ChatInputSkeleton } from '@/components/shared/chat-input/ChatInputSkeleton';
import { ComposerFooter } from '@/components/shared/ComposerFooter';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Stands in for a conversation with an agent. What holds it says what loads. */
export function AgentConversationSkeleton() {
  return (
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
  );
}
