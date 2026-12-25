import { useState } from 'react';
import { useLocation } from 'react-router';

import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { Button } from '@/components/ui/button';
import type { Integration } from '@/lib/integration';

type YourAccountButtonProps = {
  integration: Integration;
  teamId: string;
  again?: boolean;
};

export function YourAccountButton({
  integration,
  teamId,
  again = false,
}: YourAccountButtonProps) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const label = again ? 'Connect your account again' : 'Connect your account';

  return (
    <>
      <Button
        data-need="you"
        variant="default"
        aria-label={`${label} for ${integration.name}`}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>

      <ConnectDialog
        teamId={teamId}
        integration={integration.integration}
        name={integration.name}
        again={again}
        actsAs="requester"
        returnTo={pathname}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
