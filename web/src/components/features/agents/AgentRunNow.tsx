import { AgentWorking } from '@/components/features/agent/AgentWorking';
import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentNow } from '@/components/features/agents/AgentNow';
import { type Chat, phaseOf } from '@/lib/chat';
import { t } from '@/lib/i18n';
import type { RunJournal } from '@/lib/inbox';
import type { Progress } from '@/lib/run';
import { busy, doingOf, type TeamAgent } from '@/lib/team-agent';

type AgentRunNowProps = {
  slug: string;
  agent: TeamAgent;
  chat: Chat | undefined;
  journals: readonly RunJournal[];
  // Of the run that answers here, if any.
  progress: Progress | null;
};

/** What an agent does right now, below what was said. */
export function AgentRunNow({
  slug,
  agent,
  chat,
  journals,
  progress,
}: AgentRunNowProps) {
  // Work in a thread shows there. Here it would read as an answer to the last message.
  const here = chat?.scope === 'main' && busy(agent.mood) && !agent.inThread;

  if (!chat || progress === null) {
    return here && <AgentNow agent={agent} />;
  }

  // What its team sees it do is what it does in the team chat.
  const now = here
    ? agent
    : { ...agent, mood: 'thinking' as const, doing: null, inThread: null };

  return (
    <AgentWorking
      slug={slug}
      harness={chat.harness ?? ''}
      progress={progress}
      waiting={chat.waiting}
      phase={phaseOf(journals, chat.runId)}
      unsaid={t('agents.agentNow.doing', { doing: doingOf(now) })}
      lead={
        <AgentAvatar
          look={agent.look}
          mood={progress === 'in-progress' ? 'thinking' : 'idle'}
          small
          className="size-6 -ml-0.5"
        />
      }
    />
  );
}
