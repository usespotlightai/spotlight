import type { ComponentProps } from 'react';

import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { AgentThread } from '@/components/features/agents/AgentThread';
import { AwayFromThreadPane } from '@/components/features/agents/AwayFromThreadPane';
import { useAgentThread } from '@/hooks/useAgentThread';
import type { ChatSummaryResponseDto } from '@/lib/api';

type AgentThreadPaneProps = Omit<
  ComponentProps<typeof AgentThread>,
  'thread'
> & {
  // As the address names it: a thread, or the message that a new one starts from.
  id: string;
  threads: readonly ChatSummaryResponseDto[];
  backTo: string | null;
  onLeave: () => void;
};

/** A thread in the panel, beside the team chat. */
export function AgentThreadPane({
  id,
  threads,
  backTo,
  onLeave,
  ...props
}: AgentThreadPaneProps) {
  const thread = useAgentThread(props.slug, props.teamId, id, threads);

  const { chat } = thread.open;

  if (chat && chat.scope !== 'thread') {
    return (
      <AwayFromThreadPane
        id={id}
        slug={props.slug}
        teamId={props.teamId}
        agent={props.agent}
        chat={chat}
      />
    );
  }

  return (
    <>
      <AgentPanelHeader
        title={thread.title}
        backTo={backTo}
        onLeave={onLeave}
      />
      {/* What scrolls under the composer or a message fades into the panel, not into the page. */}
      <div className="@container/pane flex min-h-0 flex-1 flex-col [--color-surface:var(--card)] [--surface:var(--card)]">
        <AgentThread {...props} thread={thread} />
      </div>
    </>
  );
}
