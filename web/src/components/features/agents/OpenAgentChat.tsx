import { MessageSquareOff } from 'lucide-react';
import type { ReactNode } from 'react';

import { AgentConversationSkeleton } from '@/components/features/agents/AgentConversationSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { ButtonLink } from '@/components/ui/button-link';
import type { OpenChat } from '@/hooks/api/useOpenChat';
import { useOnceLoaded } from '@/hooks/useOnceLoaded';
import type { Chat } from '@/lib/chat';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';

type OpenAgentChatProps = {
  open: OpenChat;
  // Where someone goes whose chat is not there.
  teamChatPath: string;
  // Whether its messages say who wrote them.
  signed?: boolean;
  children: (chat: Chat) => ReactNode;
};

/** Shows a chat once it and its latest replies are there. */
export function OpenAgentChat({
  open: { query, chat, journal },
  teamChatPath,
  signed,
  children,
}: OpenAgentChatProps) {
  const opened = useOnceLoaded(chat?.id, loading(journal));

  if (failed(query)) {
    return notFound(query.error) ? (
      <Notice>
        <EmptyState
          icon={MessageSquareOff}
          title={t('agents.agentPage.chatNotFound')}
          action={
            <ButtonLink to={teamChatPath} variant="outline">
              {t('agents.agentPage.openTeamChat')}
            </ButtonLink>
          }
        >
          {t('agents.agentPage.chatNotFoundDescription')}
        </EmptyState>
      </Notice>
    ) : (
      <Notice>
        <CouldNotLoad
          what={t('agents.agentPage.chatLoadErrorSubject')}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      </Notice>
    );
  }

  if (!chat || !opened) {
    return (
      <LoadingStatus
        label={t('agents.agentPage.loadingChat')}
        className="flex min-h-0 min-w-0 flex-1"
      >
        <AgentConversationSkeleton signed={signed} />
      </LoadingStatus>
    );
  }

  return children(chat);
}
