import { useState } from 'react';
import { useLocation } from 'react-router';

import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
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
  const name = integration.name;

  return (
    <>
      <Button
        data-need="you"
        variant="default"
        aria-label={
          again
            ? t('integrations.yourAccountButton.connectAgainLabel', { name })
            : t('integrations.yourAccountButton.connectLabel', {
                name,
              })
        }
        onClick={() => setOpen(true)}
      >
        {again
          ? t('integrations.yourAccountButton.connectAgain')
          : t('integrations.yourAccountButton.connect')}
      </Button>

      <ConnectDialog
        teamId={teamId}
        integration={integration.integration}
        name={name}
        again={again}
        actsAs="requester"
        returnTo={pathname}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
