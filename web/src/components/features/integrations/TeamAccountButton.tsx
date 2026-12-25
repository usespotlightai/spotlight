import { Button } from '@/components/ui/button';
import { useConnectIntegration } from '@/hooks/api/useConnectIntegration';
import { t } from '@/lib/i18n';
import type { Integration } from '@/lib/integration';

type TeamAccountButtonProps = {
  integration: Integration;
  teamId: string;
};

export function TeamAccountButton({
  integration,
  teamId,
}: TeamAccountButtonProps) {
  const connect = useConnectIntegration(teamId);

  return (
    <Button
      data-need="team"
      variant="default"
      aria-label={
        connect.isPending
          ? undefined
          : t('integrations.teamAccountButton.connectTeamAccountForName', {
              name: integration.name,
            })
      }
      disabled={connect.isPending}
      onClick={() => connect.mutate({ integration: integration.integration })}
    >
      {connect.isPending
        ? t('integrations.teamAccountButton.opening')
        : t('integrations.teamAccountButton.connectTeamAccount')}
    </Button>
  );
}
