import { useState } from 'react';
import { type Location, Navigate, useLocation, useParams } from 'react-router';

import { AgentChatSkeleton } from '@/components/features/agent/AgentChatSkeleton';
import { ChatComposer } from '@/components/features/agent/ChatComposer';
import { ChatThread } from '@/components/features/agent/ChatThread';
import { RepliesLost } from '@/components/features/agent/RepliesLost';
import { OpenInEditor } from '@/components/features/editor/OpenInEditor';
import { FileDropZone } from '@/components/shared/attachment/FileDropZone';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { NotFound } from '@/components/shared/NotFound';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useOpenChat } from '@/hooks/api/useOpenChat';
import { useAgentChatTrail } from '@/hooks/useAgentChatTrail';
import { useAgentPlace } from '@/hooks/useAgentPlace';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { JournalDemandContext } from '@/lib/journal-demand';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { useTabTitle } from '@/lib/tab-title';
import { teamSectionPath } from '@/lib/team';
import { TrailContext, useTrail } from '@/lib/trail';

type ChatNotLoadedProps = {
  error: unknown;
  chatsAt: string;
  trail: readonly BreadcrumbSegment[];
  retrying: boolean;
  onRetry: () => void;
};

function ChatNotLoaded({
  error,
  chatsAt,
  trail,
  retrying,
  onRetry,
}: ChatNotLoadedProps) {
  if (notFound(error)) {
    return (
      <NotFound
        title={t('pages.agentChat.notFoundTitle')}
        to={chatsAt}
        action={t('pages.agentChat.openChats')}
      >
        {t('pages.agentChat.notFoundDescription')}
      </NotFound>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={<Breadcrumbs segments={trail} />} />

      <div className={THREAD_COLUMN}>
        <CouldNotLoad
          what={t('pages.agentChat.loadErrorSubject')}
          retrying={retrying}
          onRetry={onRetry}
          className="py-16 [@media(max-height:520px)]:py-4"
        />
      </div>
    </div>
  );
}

export function AgentChat() {
  const { slug, teamId, chatId } = useParams();
  const { query: thread, chat, journal } = useOpenChat(slug, teamId, chatId);

  const location: Location<unknown> = useLocation();
  const place = useAgentPlace(slug, teamId, chat);

  const [openedId, setOpenedId] = useState<string>();
  if (chat && !loading(journal) && openedId !== chat.id) {
    setOpenedId(chat.id);
  }

  const { trail, forward } = useTrail(
    useAgentChatTrail(slug, teamId, chat?.title),
  );

  useTabTitle(chat ? undefined : t('pages.agentChat.title'));

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  if (loading(thread) || (chat && openedId !== chat.id && loading(journal))) {
    return <AgentChatSkeleton />;
  }

  if (failed(thread)) {
    return (
      <ChatNotLoaded
        error={thread.error}
        chatsAt={teamSectionPath(slug, teamId, 'agent')}
        trail={trail}
        retrying={thread.isFetching}
        onRetry={() => void thread.refetch()}
      />
    );
  }

  if (!chat) {
    return null;
  }

  if (place !== null) {
    return <Navigate replace to={place} state={location.state} />;
  }

  const editing = { kind: 'chat', id: chat.id } as const;

  return (
    <TrailContext value={forward}>
      <FileDropZone className="flex min-h-0 flex-1 flex-col rounded-lg">
        <PageHeader
          title={<Breadcrumbs segments={trail} />}
          actions={<OpenInEditor slug={slug} target={editing} />}
        />

        <JournalDemandContext value={journal.demand}>
          <ChatThread
            slug={slug}
            teamId={teamId}
            chat={chat}
            journals={journal.data ?? []}
            runs={journal.demand.runs}
            notice={<RepliesLost journal={journal} />}
            footer={
              <ChatComposer
                key={chat.id}
                slug={slug}
                teamId={teamId}
                chat={chat}
              />
            }
          />
        </JournalDemandContext>
      </FileDropZone>
    </TrailContext>
  );
}
