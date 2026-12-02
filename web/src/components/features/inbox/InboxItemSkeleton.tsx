import { ConversationSkeleton } from '@/components/features/inbox/conversation/ConversationSkeleton';
import { InboxHeaderSkeleton } from '@/components/features/inbox/InboxHeaderSkeleton';
import { RunSidePanel } from '@/components/features/runs/RunSidePanel';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';

export function InboxItemSkeleton() {
  return (
    <LoadingStatus
      label="Loading the conversation"
      className="flex min-h-0 flex-1 flex-col"
    >
      <InboxHeaderSkeleton />

      <RunSidePanel>
        <ConversationSkeleton />
      </RunSidePanel>
    </LoadingStatus>
  );
}
