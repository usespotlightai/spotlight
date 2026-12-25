import { useState } from 'react';

import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { Button } from '@/components/ui/button';
import type { Integration } from '@/lib/integration';

type TeamAccountButtonProps = {
  integration: Integration;
  teamId: string;
  again?: boolean;
};

export function TeamAccountButton({
  integration,
  teamId,
  again = false,
}: TeamAccountButtonProps) {
  const [open, setOpen] = useState(false);
  const label = again ? 'Connect team account again' : 'Connect team account';

  return (
    <>
      <Button
        data-need="team"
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
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
