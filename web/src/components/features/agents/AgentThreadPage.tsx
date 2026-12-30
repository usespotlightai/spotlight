import type { ComponentProps } from 'react';
import { useNavigate } from 'react-router';

import { AgentNewThread } from '@/components/features/agents/AgentNewThread';
import { AgentThread } from '@/components/features/agents/AgentThread';
import { ToChatPlace } from '@/components/features/agents/ToChatPlace';
import { useAgentThread } from '@/hooks/useAgentThread';
import { NEW_THREAD, STARTED_THREAD } from '@/lib/agent-view';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { agentThreadPath } from '@/lib/team-agent';

type AgentThreadPageProps = Omit<
  ComponentProps<typeof AgentThread>,
  'thread'
> & {
  // As the address names it: a thread, the message that a new one starts from, or a new one.
  id: string;
  threads: readonly ChatSummaryResponseDto[];
};

/** A thread that fills the page, as it does in a tab of its own. */
export function AgentThreadPage({
  id,
  threads,
  ...props
}: AgentThreadPageProps) {
  const { slug, teamId, agent } = props;
  const navigate = useNavigate();

  if (id === NEW_THREAD) {
    return (
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto pt-3 @xl/pane:pt-5">
        <AgentNewThread
          slug={slug}
          teamId={teamId}
          agent={agent}
          onStarted={(threadId) =>
            void navigate(agentThreadPath(slug, teamId, agent.id, threadId), {
              replace: true,
              state: { [STARTED_THREAD]: threadId },
            })
          }
        />
      </div>
    );
  }

  return <StartedThread key={id} id={id} threads={threads} {...props} />;
}

function StartedThread({ id, threads, ...props }: AgentThreadPageProps) {
  const thread = useAgentThread(props.slug, props.teamId, id, threads);
  const { chat } = thread.open;

  // Only its own page says that a chat is private.
  if (chat && chat.scope !== 'thread') {
    return (
      <ToChatPlace
        slug={props.slug}
        teamId={props.teamId}
        agent={props.agent}
        chat={chat}
      />
    );
  }

  return <AgentThread {...props} thread={thread} />;
}
