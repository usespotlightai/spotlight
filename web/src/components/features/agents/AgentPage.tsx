import { type ReactNode, useRef } from 'react';

import {
  AgentComposer,
  type SendToAgent,
} from '@/components/features/agents/AgentComposer';
import { AgentConversation } from '@/components/features/agents/AgentConversation';
import { AgentPageHeader } from '@/components/features/agents/AgentPageHeader';
import { AgentPanel } from '@/components/features/agents/AgentPanel';
import { AgentPanelView } from '@/components/features/agents/AgentPanelView';
import { FileDropZone } from '@/components/shared/attachment/FileDropZone';
import { useAgentPane } from '@/hooks/useAgentPane';
import { useNarrowerThan } from '@/hooks/useNarrowerThan';
import { type AgentView, behind, DETAILS_VIEW } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { Team } from '@/lib/team';
import { type AgentPageData, NEW_CHAT } from '@/lib/team-agent';

// The width of `@4xl/pane`, from where the panel fits beside the conversation.
const ROOM_BESIDE_PX = 896;

const knownIn =
  ({ entries, artifacts }: AgentPageData) =>
  (view: AgentView): boolean =>
    view.kind === 'details' ||
    (view.kind === 'thread' ? entries : artifacts).some(
      (each) => each.id === view.id,
    );

const labelOf = (data: AgentPageData, view: AgentView): string => {
  switch (view.kind) {
    case 'details':
      return t('agents.agentPage.about', { name: data.agent.name });
    case 'thread':
      return t('agents.threadPane.title');
    case 'artifact':
      return (
        data.artifacts.find((each) => each.id === view.id)?.title ??
        t('agents.agentAside.artifacts')
      );
  }
};

type AgentPageProps = {
  slug: string;
  team: Team;
  data: AgentPageData;
  // The private chat shown in place of the team's conversation.
  chatId?: string;
  // Shown in place of a conversation.
  settings?: ReactNode;
  onSend: SendToAgent;
  onReply: (entryId: string, ...sent: Parameters<SendToAgent>) => void;
};

export function AgentPage({
  slug,
  team,
  data,
  chatId,
  settings,
  onSend,
  onReply,
}: AgentPageProps) {
  const { agent } = data;
  const rowRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowerThan(rowRef, ROOM_BESIDE_PX);
  const { panelRef, toggleRef, ...pane } = useAgentPane(narrow, knownIn(data));
  const chat = data.privateChats.find((each) => each.id === chatId);
  const inPrivate = nonEmpty(chatId);
  const inSettings = settings !== undefined;
  const message = inPrivate
    ? t('agents.agentPage.privatePlaceholder', { name: agent.name })
    : t('agents.agentPage.placeholder', { name: agent.name });
  const backTo = (view: AgentView): string | null => {
    const back = behind(pane.views, view);

    if (back === null) {
      return null;
    }

    return back.kind === 'thread'
      ? t('agents.agentPanel.backToThread')
      : t('agents.agentPanel.backTo', { name: agent.name });
  };

  return (
    <FileDropZone className="flex min-h-0 flex-1 flex-col rounded-lg">
      <AgentPageHeader
        slug={slug}
        team={team}
        agent={agent}
        within={
          inSettings
            ? t('agents.agentAside.settings')
            : chatId === NEW_CHAT
              ? t('agents.agentAside.newChat')
              : chat?.title
        }
        inPrivate={inPrivate}
        panelShown={pane.shown}
        toggleRef={toggleRef}
        onTogglePanel={pane.toggle}
      />

      <div ref={rowRef} className="relative flex min-h-0 flex-1">
        {settings ?? (
          <AgentConversation
            key={chatId ?? agent.id}
            slug={slug}
            teamId={team.id}
            agent={agent}
            needsHost={data.needsHost}
            entries={inPrivate ? (chat?.entries ?? []) : data.entries}
            artifacts={data.artifacts}
            threads={inPrivate ? undefined : data.threads}
            here={!inPrivate}
            footer={
              <AgentComposer
                slug={slug}
                draftKey={`agent:${agent.id}:${chatId ?? 'team'}`}
                label={message}
                placeholder={message}
                onSend={onSend}
              />
            }
          />
        )}

        <AgentPanel
          ref={panelRef}
          label={labelOf(data, pane.views.at(-1) ?? DETAILS_VIEW)}
          views={pane.views}
          shownBeside={pane.shownBeside}
          shownOver={pane.shownOver}
        >
          {(view) => (
            <AgentPanelView
              slug={slug}
              teamId={team.id}
              data={data}
              view={view}
              chatId={chatId ?? null}
              inSettings={inSettings}
              over={narrow}
              backTo={backTo(view)}
              onLeave={pane.back}
              onReply={onReply}
            />
          )}
        </AgentPanel>
      </div>
    </FileDropZone>
  );
}
