import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { t } from '@/lib/i18n';
import { doingOf, type TeamAgent } from '@/lib/team-agent';

export function AgentNow({ agent }: { agent: TeamAgent }) {
  return (
    <p className="flex items-center gap-2 text-xs">
      <AgentAvatar
        look={agent.look}
        mood={agent.mood}
        small
        className="size-6 -ml-0.5"
      />
      <span className="min-w-0 truncate step-shine">
        {t('agents.agentNow.doing', { doing: doingOf(agent) })}
      </span>
    </p>
  );
}
