import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { ButtonLink } from '@/components/ui/button-link';
import { useAgentNeedsRunner } from '@/hooks/useAgentNeedsRunner';
import { t } from '@/lib/i18n';
import { runnersPath } from '@/lib/runner';
import type { TeamAgent } from '@/lib/team-agent';

type AgentHelloProps = {
  slug: string;
  agent: TeamAgent;
  needsHost?: boolean;
};

export function AgentHello({
  slug,
  agent,
  needsHost = false,
}: AgentHelloProps) {
  const needsRunner = useAgentNeedsRunner(slug, agent.name);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-10 text-center">
      <AgentAvatar look={agent.look} mood={agent.mood} className="size-24" />

      <div className="flex max-w-xs flex-col gap-1">
        <p className="font-medium text-foreground text-lg">{agent.name}</p>
        {agent.role !== '' && (
          <p className="text-muted-foreground text-sm">{agent.role}</p>
        )}
        <p className="mt-2 text-muted-foreground text-sm">
          {needsHost
            ? needsRunner
            : t('agents.agentHello.description', { name: agent.name })}
        </p>
      </div>

      {needsHost && (
        <ButtonLink to={runnersPath(slug)} variant="outline">
          {t('onboarding.setupSteps.goToRunners')}
        </ButtonLink>
      )}
    </div>
  );
}
