import { useRef } from 'react';

import { AgentMain } from '@/components/features/agents/AgentMain';
import { AgentPageHeader } from '@/components/features/agents/AgentPageHeader';
import { AgentPanel } from '@/components/features/agents/AgentPanel';
import { AgentPanelView } from '@/components/features/agents/AgentPanelView';
import { FileDropZone } from '@/components/shared/attachment/FileDropZone';
import { useAgentThreads, useMainChat } from '@/hooks/api/useAgentChats';
import { useArtifacts } from '@/hooks/api/useArtifacts';
import { useOpenChat } from '@/hooks/api/useOpenChat';
import { useReadEveryPage } from '@/hooks/api/usePagedList';
import { useAgentPane } from '@/hooks/useAgentPane';
import { useNarrowerThan } from '@/hooks/useNarrowerThan';
import {
  type AgentView,
  behind,
  DETAILS_VIEW,
  NEW_THREAD,
  threadNamed,
} from '@/lib/agent-view';
import type { ArtifactResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { loading } from '@/lib/query';
import type { Team } from '@/lib/team';
import { NEW_CHAT, type TeamAgent } from '@/lib/team-agent';

// The width of `@4xl/pane`, from where the panel fits beside the conversation.
const ROOM_BESIDE_PX = 896;

const labelOf = (
  view: AgentView,
  agent: TeamAgent,
  artifacts: readonly ArtifactResponseDto[],
): string => {
  switch (view.kind) {
    case 'details':
      return t('agents.agentPage.about', { name: agent.name });
    case 'notebook':
      return t('agents.notebook.title');
    case 'goal':
      return t('agents.goalPane.title');
    case 'thread':
      return view.id === NEW_THREAD
        ? t('agents.agentAside.newThread')
        : t('agents.threadPane.title');
    case 'artifact':
      return (
        artifacts.find((each) => each.id === view.id)?.title ??
        t('agents.agentAside.artifacts')
      );
  }
};

type AgentPageProps = {
  slug: string;
  team: Team;
  agent: TeamAgent;
  // The chat that the address names. A thread has a view of its own, but older links name it here.
  chatId?: string;
  // The thread shown in place of the team chat.
  threadId?: string;
  // Whether the settings show in place of a chat.
  inSettings: boolean;
};

export function AgentPage({
  slug,
  team,
  agent,
  chatId,
  threadId,
  inSettings,
}: AgentPageProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowerThan(rowRef, ROOM_BESIDE_PX);
  const mainChat = useMainChat(team.id, agent.id);
  const onTeam = nonEmpty(mainChat.data);
  const inThread = nonEmpty(threadId);
  const inTeamChat = !nonEmpty(chatId) && !inThread && !inSettings;
  const main = useOpenChat(
    // A thread shows only the message it is about, so the rest stays unread.
    inThread ? undefined : slug,
    team.id,
    inTeamChat || inThread ? (mainChat.data ?? undefined) : undefined,
  );
  const own = useOpenChat(
    slug,
    team.id,
    chatId === NEW_CHAT ? undefined : chatId,
  );
  // Nothing calls a chat private before it is known to be.
  const privateChat = own.chat?.scope === 'private' ? own.chat : undefined;
  const threadList = useAgentThreads(team.id, agent.id, onTeam);
  const { data: artifacts = [] } = useArtifacts(onTeam ? team.id : undefined, {
    agent: agent.id,
  });
  // A reply starts a thread only where there is none yet, so all of them must be known.
  useReadEveryPage(threadList, inTeamChat || inThread);
  const threads = threadList.data ?? [];
  const { panelRef, toggleRef, ...pane } = useAgentPane(
    narrow,
    (view) => onTeam && (view.kind !== 'thread' || inTeamChat),
  );
  const backTo = (view: AgentView): string | null => {
    const back = behind(pane.views, view);

    if (back === null) {
      return null;
    }

    return back.kind === 'thread'
      ? t('agents.agentPanel.backToThread')
      : t('agents.agentPanel.backTo', { name: agent.name });
  };

  const placeName = (): string | undefined => {
    if (inSettings) {
      return t('agents.agentAside.settings');
    }

    if (inThread) {
      return threadId === NEW_THREAD
        ? t('agents.agentAside.newThread')
        : (threadNamed(threads, threadId)?.title ??
            t('agents.threadPane.title'));
    }

    return chatId === NEW_CHAT
      ? t('agents.agentAside.newChat')
      : privateChat?.title;
  };

  return (
    <FileDropZone className="flex min-h-0 flex-1 flex-col rounded-lg">
      <AgentPageHeader
        slug={slug}
        team={team}
        agent={agent}
        within={placeName()}
        inTeamChat={inTeamChat}
        inPrivate={chatId === NEW_CHAT || privateChat !== undefined}
        privateChatId={privateChat?.id}
        panelShown={pane.shown}
        toggleRef={toggleRef}
        onTogglePanel={pane.toggle}
      />

      <div ref={rowRef} className="relative flex min-h-0 flex-1">
        <AgentMain
          slug={slug}
          team={team}
          agent={agent}
          chatId={chatId}
          threadId={threadId}
          inSettings={inSettings}
          mainChat={mainChat}
          main={main}
          own={own}
          threads={threads}
          artifacts={artifacts}
        />

        <AgentPanel
          ref={panelRef}
          label={labelOf(pane.views.at(-1) ?? DETAILS_VIEW, agent, artifacts)}
          views={pane.views}
          shownBeside={pane.shownBeside}
          shownOver={pane.shownOver}
        >
          {(view) => (
            <AgentPanelView
              slug={slug}
              teamId={team.id}
              agent={agent}
              view={view}
              onTeam={loading(mainChat) ? undefined : onTeam}
              main={main}
              threads={threads}
              artifacts={artifacts}
              chatId={chatId ?? null}
              threadId={threadId ?? null}
              inSettings={inSettings}
              over={narrow}
              backTo={backTo(view)}
              onLeave={pane.back}
            />
          )}
        </AgentPanel>
      </div>
    </FileDropZone>
  );
}
