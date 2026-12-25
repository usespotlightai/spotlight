import { ArrowLeftRight } from 'lucide-react';
import { useState } from 'react';

import { ConnectDialog } from '@/components/shared/ConnectDialog';
import { RowActions } from '@/components/shared/RowActions';
import { t } from '@/lib/i18n';
import type { Integration } from '@/lib/integration';

type TeamAccountActionsProps = {
  integration: Integration;
  teamId: string;
};

export function TeamAccountActions({
  integration,
  teamId,
}: TeamAccountActionsProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <RowActions
        label={t('integrations.teamAccountActions.actionsForTheTeamsName', {
          name: integration.name,
        })}
        actions={[
          {
            label: t('integrations.teamAccountActions.changeAccount'),
            icon: ArrowLeftRight,
            onSelect: () => setOpen(true),
          },
        ]}
      />

      <ConnectDialog
        teamId={teamId}
        integration={integration.integration}
        name={integration.name}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
