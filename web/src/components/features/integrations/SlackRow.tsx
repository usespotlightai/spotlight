import { IntegrationLogo } from '@/components/features/integrations/IntegrationLogo';
import { IntegrationRowFrame } from '@/components/features/integrations/IntegrationRowFrame';
import { SlackDetails } from '@/components/features/integrations/SlackDetails';
import { SlackNeed } from '@/components/features/integrations/SlackNeed';
import { useAgentsOfTeam } from '@/hooks/api/useAgents';
import type { SlackConnectionResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

const summaryOf = (
  { available, status, account }: SlackConnectionResponseDto,
  waiting: number,
): string => {
  if (status === 'disconnecting') {
    return t('integrations.slackRow.disconnecting');
  }

  if (status === 'not-connected') {
    return available
      ? t('integrations.slackRow.purpose')
      : t('integrations.slackRow.ownApp');
  }

  if (waiting > 0) {
    return t('integrations.slackRow.waiting', { count: waiting });
  }

  return account === null
    ? t('integrations.slackRow.connected')
    : t('integrations.slackRow.connectedTo', { account });
};

type SlackRowProps = {
  slug: string;
  teamId: string;
  slack: SlackConnectionResponseDto;
  admin: boolean;
  // The team connected Slack with an app of its own, as the guide says.
  ownApp: boolean;
};

export function SlackRow({
  slug,
  teamId,
  slack,
  admin,
  ownApp,
}: SlackRowProps) {
  const statuses = new Map(
    slack.agents.map((each) => [each.agentId, each.status]),
  );
  const agents = useAgentsOfTeam(slug, teamId).flatMap((agent) => {
    const status = statuses.get(agent.id);

    return status ? [{ agent, status }] : [];
  });

  if (ownApp && !slack.available && slack.status === 'not-connected') {
    return null;
  }

  return (
    <IntegrationRowFrame
      slot="slack"
      logo={
        <IntegrationLogo logo={null} name={t('integrations.slackRow.name')} />
      }
      name={t('integrations.slackRow.name')}
      summary={summaryOf(
        slack,
        agents.filter((each) => each.status === 'waiting').length,
      )}
      need={
        <SlackNeed slug={slug} teamId={teamId} slack={slack} admin={admin} />
      }
    >
      <SlackDetails
        slug={slug}
        teamId={teamId}
        slack={slack}
        agents={agents}
        admin={admin}
      />
    </IntegrationRowFrame>
  );
}
