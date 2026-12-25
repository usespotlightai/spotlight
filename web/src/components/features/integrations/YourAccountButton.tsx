import { useLocation } from 'react-router';

import { Button } from '@/components/ui/button';
import { useConnectIntegration } from '@/hooks/api/useConnectIntegration';
import { t } from '@/lib/i18n';
import type { Integration } from '@/lib/integration';

type YourAccountButtonProps = {
  integration: Integration;
  teamId: string;
};

export function YourAccountButton({
  integration,
  teamId,
}: YourAccountButtonProps) {
  const { pathname } = useLocation();
  const connect = useConnectIntegration(teamId);

  return (
    <Button
      data-need="you"
      variant="default"
      aria-label={
        connect.isPending
          ? undefined
          : t('integrations.yourAccountButton.connectYourAccountForName', {
              name: integration.name,
            })
      }
      disabled={connect.isPending}
      onClick={() =>
        connect.mutate({
          integration: integration.integration,
          actsAs: 'requester',
          returnTo: pathname,
        })
      }
    >
      {connect.isPending
        ? t('integrations.yourAccountButton.opening')
        : t('integrations.yourAccountButton.connectYourAccount')}
    </Button>
  );
}
