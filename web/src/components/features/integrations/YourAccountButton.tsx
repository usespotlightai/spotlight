import { useLocation } from 'react-router';

import { Button } from '@/components/ui/button';
import { useConnectIntegration } from '@/hooks/api/useConnectIntegration';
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
          : `Connect your account for ${integration.name}`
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
      {connect.isPending ? 'Opening…' : 'Connect your account'}
    </Button>
  );
}
