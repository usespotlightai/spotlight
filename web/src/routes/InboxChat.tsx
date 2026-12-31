import { useParams } from 'react-router';

import { AgentChatSkeleton } from '@/components/features/agent/AgentChatSkeleton';
import {
  ChatNotFound,
  ChatNotLoaded,
} from '@/components/features/agent/ChatNotLoaded';
import { AgentPrivateChat } from '@/components/features/agents/AgentPrivateChat';
import { PrivateMark } from '@/components/features/agents/PrivateMark';
import { ToChatPlace } from '@/components/features/agents/ToChatPlace';
import { OpenInEditor } from '@/components/features/editor/OpenInEditor';
import { FileDropZone } from '@/components/shared/attachment/FileDropZone';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useAgents, useAgentsOfTeam } from '@/hooks/api/useAgents';
import { useArtifacts } from '@/hooks/api/useArtifacts';
import { useOpenChat } from '@/hooks/api/useOpenChat';
import { useAgentChatTrail } from '@/hooks/useAgentChatTrail';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';
import { useTabTitle } from '@/lib/tab-title';
import { teamPath } from '@/lib/team';
import { TrailContext, useTrail } from '@/lib/trail';

/** A private chat with an agent, opened beside the inbox. */
export function InboxChat() {
  const { slug, teamId, chatId } = useParams();
  const open = useOpenChat(slug, teamId, chatId);
  const { query, chat } = open;
  const agents = useAgents(slug);
  const ofTeam = useAgentsOfTeam(slug, teamId);
  // One from before every chat had an agent opens with the first of its team.
  const agent =
    chat &&
    ofTeam.find((each) => chat.agentId === null || each.id === chat.agentId);
  const { data: artifacts = [] } = useArtifacts(agent && teamId, {
    agent: agent?.id ?? '',
  });
  const { trail, forward } = useTrail(
    useAgentChatTrail(slug, teamId, agent, chat?.title),
  );

  useTabTitle(chat ? undefined : t('pages.agentChat.title'));

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  const teamAt = teamPath(slug, teamId);
  const lost = [query, agents].find((each) => failed(each));

  if (lost) {
    return (
      <ChatNotLoaded
        error={query.error}
        teamAt={teamAt}
        trail={trail}
        retrying={lost.isFetching}
        onRetry={() => void lost.refetch()}
      />
    );
  }

  if (!chat || !agents.data) {
    return <AgentChatSkeleton />;
  }

  if (!agent) {
    return <ChatNotFound teamAt={teamAt} />;
  }

  if (chat.scope !== 'private') {
    return (
      <ToChatPlace slug={slug} teamId={teamId} agent={agent} chat={chat} />
    );
  }

  return (
    <TrailContext value={forward}>
      <FileDropZone className="flex min-h-0 flex-1 flex-col rounded-lg">
        <PageHeader
          title={<Breadcrumbs segments={trail} />}
          trailing={<PrivateMark />}
          actions={
            <OpenInEditor slug={slug} target={{ kind: 'chat', id: chat.id }} />
          }
        />

        <AgentPrivateChat
          key={chat.id}
          slug={slug}
          teamId={teamId}
          agent={agent}
          open={open}
          artifacts={artifacts}
        />
      </FileDropZone>
    </TrailContext>
  );
}
