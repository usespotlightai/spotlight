import { Unplug } from 'lucide-react';

import { RowActions } from '@/components/shared/RowActions';
import { useDisconnectIntegration } from '@/hooks/api/useDisconnectIntegration';
import { t } from '@/lib/i18n';
import type { Integration } from '@/lib/integration';

type YourAccountActionsProps = {
  integration: Integration;
  teamId: string;
};

export function YourAccountActions({
  integration,
  teamId,
}: YourAccountActionsProps) {
  const disconnect = useDisconnectIntegration(teamId);

  return (
    <RowActions
      label={t('integrations.yourAccountActions.actionsForYourNameAccount', {
        name: integration.name,
      })}
      disabled={disconnect.isPending}
      actions={[
        {
          label: t('integrations.yourAccountActions.disconnect'),
          icon: Unplug,
          onSelect: () => disconnect.mutate(integration.integration),
        },
      ]}
    />
  );
}
