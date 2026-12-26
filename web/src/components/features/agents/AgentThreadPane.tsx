import {
  AgentComposer,
  type SendToAgent,
} from '@/components/features/agents/AgentComposer';
import { AgentConversation } from '@/components/features/agents/AgentConversation';
import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { t } from '@/lib/i18n';
import type { AgentEntry, AgentPageData } from '@/lib/team-agent';

type AgentThreadPaneProps = {
  slug: string;
  teamId: string;
  data: AgentPageData;
  start: AgentEntry;
  backTo: string | null;
  onSend: SendToAgent;
  onLeave: () => void;
};

export function AgentThreadPane({
  slug,
  teamId,
  data,
  start,
  backTo,
  onSend,
  onLeave,
}: AgentThreadPaneProps) {
  const thread = data.threads.find((each) => each.entryId === start.id);

  return (
    <>
      <AgentPanelHeader
        title={thread?.title ?? t('agents.threadPane.title')}
        backTo={backTo}
        onLeave={onLeave}
      />
      <div className="@container/pane flex min-h-0 flex-1 flex-col">
        <AgentConversation
          slug={slug}
          teamId={teamId}
          agent={data.agent}
          entries={[start, ...(thread?.replies ?? [])]}
          artifacts={data.artifacts}
          threadId={start.id}
          here={false}
          footer={
            <AgentComposer
              slug={slug}
              draftKey={`agent-thread:${start.id}`}
              label={t('agents.threadPane.label')}
              placeholder={t('agents.threadPane.placeholder')}
              onSend={onSend}
            />
          }
        />
      </div>
    </>
  );
}
