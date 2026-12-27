import { AgentDot } from '@/components/features/agents/AgentDot';
import { t } from '@/lib/i18n';
import {
  busy,
  doingOf,
  needsViewer,
  stateOf,
  type TeamAgent,
} from '@/lib/team-agent';
import { cn } from '@/lib/utils';

/** What an agent does now, on one line. It moves only while the agent works. */
export function AgentActivity({ agent }: { agent: TeamAgent }) {
  const works = busy(agent.mood);
  const words = works
    ? t('agents.agentNow.doing', { doing: doingOf(agent) })
    : stateOf(agent);

  return (
    <p className="flex h-5 max-w-full items-center justify-center gap-1.5 text-xs">
      <AgentDot agent={{ ...agent, unread: false }} />
      <span
        title={words}
        className={cn(
          'min-w-0 truncate',
          works
            ? 'step-shine'
            : needsViewer(agent)
              ? 'text-foreground'
              : 'text-muted-foreground',
        )}
      >
        {words}
      </span>
    </p>
  );
}
