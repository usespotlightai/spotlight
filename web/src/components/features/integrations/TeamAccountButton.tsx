import { useState } from 'react';

import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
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
  const name = integration.name;

  return (
    <>
      <Button
        data-need="team"
        variant="default"
        aria-label={
          again
            ? t(
                'integrations.teamAccountButton.connectTeamAccountAgainForName',
                { name },
              )
            : t('integrations.teamAccountButton.connectTeamAccountForName', {
                name,
              })
        }
        onClick={() => setOpen(true)}
      >
        {again
          ? t('integrations.teamAccountButton.connectTeamAccountAgain')
          : t('integrations.teamAccountButton.connectTeamAccount')}
      </Button>

      <ConnectDialog
        teamId={teamId}
        integration={integration.integration}
        name={name}
        again={again}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
