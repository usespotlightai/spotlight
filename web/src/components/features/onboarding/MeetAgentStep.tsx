import { SetupStep } from '@/components/features/onboarding/SetupStep';
import { ButtonLink } from '@/components/ui/button-link';
import { useAgentMet } from '@/hooks/api/useAgentMet';
import { t } from '@/lib/i18n';
import { agentPath, type TeamAgent } from '@/lib/team-agent';

type MeetAgentStepProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  hostConnected: boolean;
};

export function MeetAgentStep({
  slug,
  teamId,
  agent,
  hostConnected,
}: MeetAgentStepProps) {
  const met = useAgentMet(teamId, agent.id);

  return (
    <SetupStep
      title={t('onboarding.meetAgentStep.title', { name: agent.name })}
      description={t('onboarding.meetAgentStep.description', {
        name: agent.name,
      })}
      done={met}
      disabled={!hostConnected}
      action={
        <ButtonLink to={agentPath(slug, teamId, agent.id)} variant="outline">
          {t('onboarding.meetAgentStep.openChat')}
        </ButtonLink>
      }
    />
  );
}
