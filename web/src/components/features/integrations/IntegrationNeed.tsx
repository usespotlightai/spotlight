import { TeamAccountButton } from '@/components/features/integrations/TeamAccountButton';
import { YourAccountButton } from '@/components/features/integrations/YourAccountButton';
import { t } from '@/lib/i18n';
import {
  actsAsEachPerson,
  type Integration,
  type MyConnection,
} from '@/lib/integration';

type IntegrationNeedProps = {
  integration: Integration;
  teamId: string;
  admin: boolean;
  mine: MyConnection | null;
};

export function IntegrationNeed({
  integration,
  teamId,
  admin,
  mine,
}: IntegrationNeedProps) {
  if (integration.connectionStatus === 'disconnected') {
    return admin ? (
      <TeamAccountButton integration={integration} teamId={teamId} />
    ) : (
      <span className="text-muted-foreground text-xs">
        {t('integrations.integrationNeed.waitingForAnAdmin')}
      </span>
    );
  }

  if (admin && integration.newHosts.length > 0) {
    return (
      <TeamAccountButton integration={integration} teamId={teamId} again />
    );
  }

  if (actsAsEachPerson(integration) && !mine) {
    return <YourAccountButton integration={integration} teamId={teamId} />;
  }

  if (mine && mine.newHosts.length > 0) {
    return (
      <YourAccountButton integration={integration} teamId={teamId} again />
    );
  }

  return null;
}
