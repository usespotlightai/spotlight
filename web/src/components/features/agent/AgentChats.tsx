import { ChatRow } from '@/components/features/agent/ChatRow';
import { ChatRowSkeleton } from '@/components/features/agent/ChatRowSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { ShowMore } from '@/components/shared/ShowMore';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import { ScrollArea } from '@/components/ui/scroll-area';
import { usePrefetchChatJournal } from '@/hooks/api/useChatJournal';
import { useChats } from '@/hooks/api/useChats';
import { chatPath } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';
import { cn } from '@/lib/utils';

const LIST = 'flex flex-col gap-0.5';

type AgentChatsProps = {
  slug: string;
  teamId: string;
};

export function AgentChats({ slug, teamId }: AgentChatsProps) {
  const prefetch = usePrefetchChatJournal();
  const chats = useChats(teamId);
  const planned = chats.data ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-16 flex-1" contentClassName="min-h-full">
        <div className={cn(THREAD_COLUMN, 'flex flex-col')}>
          {loading(chats) && (
            <LoadingStatus label={t('agent.agentChats.loading')}>
              <ol className={LIST}>
                <ChatRowSkeleton />
              </ol>
            </LoadingStatus>
          )}

          {failed(chats) && (
            <CouldNotLoad
              what={t('agent.agentChats.loadErrorSubject')}
              retrying={chats.isFetching}
              onRetry={() => void chats.refetch()}
              className="py-16 [@media(max-height:520px)]:py-4"
            />
          )}

          {planned.length > 0 && (
            <ol className={LIST}>
              {planned.map((chat) => (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  to={chatPath(slug, teamId, chat.id)}
                  onIntent={() => prefetch(teamId, chat.id)}
                />
              ))}
            </ol>
          )}

          {planned.length > 0 && (
            <ShowMore
              list={chats}
              what={t('agent.agentChats.olderChats')}
              className="mt-2"
            />
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
