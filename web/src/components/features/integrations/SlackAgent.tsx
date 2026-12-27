import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { Button } from '@/components/ui/button';
import { useInstallAgentInSlack } from '@/hooks/api/useInstallAgentInSlack';
import type { AgentInSlackResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

export type AgentInSlack = {
  readonly agent: TeamAgent;
  readonly status: AgentInSlackResponseDto['status'];
};

const STATUS: Record<AgentInSlack['status'], string> = {
  creating: t('integrations.slackAgent.status.creating'),
  waiting: t('integrations.slackAgent.status.waiting'),
  ready: t('integrations.slackAgent.status.ready'),
};

type SlackAgentProps = {
  slug: string;
  teamId: string;
  inSlack: AgentInSlack;
  admin: boolean;
};

export function SlackAgent({
  slug,
  teamId,
  inSlack: { agent, status },
  admin,
}: SlackAgentProps) {
  const install = useInstallAgentInSlack(slug, teamId);
  const refused =
    install.data?.installed === false && install.data.url === null;

  return (
    <li className="flex min-h-7 items-center justify-between gap-x-4">
      <span className="flex min-w-0 items-center gap-2">
        <AgentAvatar look={agent.look} still />
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="truncate">{agent.name}</span>
          <span className="text-muted-foreground text-xs">
            {status === 'waiting' && refused
              ? t('integrations.slackAgent.askSlackAdmin')
              : STATUS[status]}
          </span>
        </span>
      </span>

      {admin && status === 'waiting' && (
        <Button
          variant="outline"
          size="sm"
          aria-label={t('integrations.slackAgent.installLabel', {
            name: agent.name,
          })}
          disabled={install.isPending}
          onClick={() => install.mutate(agent.id)}
        >
          {install.isPending
            ? t('integrations.slackAgent.installing')
            : t('integrations.slackAgent.install')}
        </Button>
      )}
    </li>
  );
}
