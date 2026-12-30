import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { AgentConversation } from '@/components/features/agents/AgentConversation';
import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { AgentThreadStart } from '@/components/features/agents/AgentThreadStart';
import { AwayFromThreadPane } from '@/components/features/agents/AwayFromThreadPane';
import { OpenAgentChat } from '@/components/features/agents/OpenAgentChat';
import { useOpenChat, type OpenChat } from '@/hooks/api/useOpenChat';
import { useReplyInThread } from '@/hooks/api/useReplyInThread';
import { agentEntriesOf } from '@/lib/agent-entries';
import { startOfThread } from '@/lib/agent-view';
import type { ArtifactResponseDto, ChatSummaryResponseDto } from '@/lib/api';
import type { Chat } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { JournalDemandContext } from '@/lib/journal-demand';
import { agentPath, type TeamAgent } from '@/lib/team-agent';

type AgentThreadPaneProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  // As the address names it: a thread, or the message that a new one starts from.
  id: string;
  main: OpenChat;
  threads: readonly ChatSummaryResponseDto[];
  artifacts: readonly ArtifactResponseDto[];
  backTo: string | null;
  onLeave: () => void;
};

// What the team chat says at the message that a thread starts from.
const entriesFrom = (
  { chat, journal }: OpenChat,
  from: number | null | undefined,
  artifacts: readonly ArtifactResponseDto[],
) =>
  chat && from !== null && from !== undefined
    ? agentEntriesOf({
        chat,
        journals: journal.data ?? [],
        runs: journal.demand.runs,
        artifacts,
        work: false,
      }).filter((entry) => entry.origin === from)
    : [];

export function AgentThreadPane({
  slug,
  teamId,
  agent,
  id,
  main,
  threads,
  artifacts,
  backTo,
  onLeave,
}: AgentThreadPaneProps) {
  const position = startOfThread(id);
  const thread = threads.find((each) =>
    position === null ? each.id === id : each.startedFrom === position,
  );
  const threadId = thread?.id ?? (position === null ? id : undefined);
  const open = useOpenChat(slug, teamId, threadId);
  const reply = useReplyInThread();
  const from = position ?? thread?.startedFrom ?? open.chat?.startedFrom;
  const about = entriesFrom(main, from, artifacts);
  const start =
    main.chat && about.length > 0 ? (
      <JournalDemandContext value={main.journal.demand}>
        <AgentThreadStart
          slug={slug}
          teamId={teamId}
          agent={agent}
          main={main.chat}
          entries={about}
          artifacts={artifacts}
          threadId={id}
        />
      </JournalDemandContext>
    ) : undefined;
  const conversation = (chat?: Chat) => (
    <AgentConversation
      slug={slug}
      teamId={teamId}
      agent={agent}
      chat={chat}
      journal={open.journal}
      artifacts={artifacts}
      start={start}
      startAt={about.at(-1)?.at}
      threadId={id}
      footer={
        <AgentComposer
          slug={slug}
          teamId={teamId}
          chat={chat}
          draftKey={`agent-thread:${agent.id}:${from ?? id}`}
          label={t('agents.threadPane.label')}
          placeholder={t('agents.threadPane.placeholder')}
          starting={reply.isPending}
          onStart={({ body, attachments }, restore) => {
            if (position !== null) {
              reply.mutate(
                {
                  id: crypto.randomUUID(),
                  teamId,
                  agentId: agent.id,
                  position,
                  body,
                  attachments,
                },
                { onError: restore },
              );
            }
          }}
        />
      }
    />
  );

  if (open.chat && open.chat.scope !== 'thread') {
    return (
      <AwayFromThreadPane
        id={id}
        slug={slug}
        teamId={teamId}
        agent={agent}
        chat={open.chat}
      />
    );
  }

  return (
    <>
      <AgentPanelHeader
        title={
          open.chat?.title ?? thread?.title ?? t('agents.threadPane.title')
        }
        backTo={backTo}
        onLeave={onLeave}
      />
      {/* What scrolls under the composer or a message fades into the panel, not into the page. */}
      <div className="@container/pane flex min-h-0 flex-1 flex-col [--color-surface:var(--card)] [--surface:var(--card)]">
        {threadId === undefined ? (
          conversation()
        ) : (
          <OpenAgentChat
            open={open}
            teamChatPath={agentPath(slug, teamId, agent.id)}
          >
            {conversation}
          </OpenAgentChat>
        )}
      </div>
    </>
  );
}
