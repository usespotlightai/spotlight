import { ArrowLeftRight } from 'lucide-react';

import { RowActions } from '@/components/shared/RowActions';
import { useConnectIntegration } from '@/hooks/api/useConnectIntegration';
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
  const connect = useConnectIntegration(teamId);

  return (
    <RowActions
      label={t('integrations.teamAccountActions.actionsForTheTeamsName', {
        name: integration.name,
      })}
      disabled={connect.isPending}
      actions={[
        {
          label: t('integrations.teamAccountActions.changeAccount'),
          icon: ArrowLeftRight,
          onSelect: () =>
            connect.mutate({ integration: integration.integration }),
        },
      ]}
    />
  );
}
