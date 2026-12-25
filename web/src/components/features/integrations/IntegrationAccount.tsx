import type { ReactNode } from 'react';

import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type IntegrationAccountProps = {
  linkedAccount: string | null;
  connected: boolean;
  problem?: string | null;
  waits?: string | null;
  purpose: string;
  action?: ReactNode;
};

export function IntegrationAccount({
  linkedAccount,
  connected,
  problem = null,
  waits = null,
  purpose,
  action,
}: IntegrationAccountProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="flex min-w-0 flex-1 basis-24 flex-col">
        <span
          className={connected ? 'text-foreground' : 'text-muted-foreground'}
        >
          {connected
            ? (linkedAccount ?? t('integrations.integrationAccount.connected'))
            : (problem ?? t('integrations.integrationAccount.notConnected'))}
        </span>
        <span className="text-muted-foreground text-xs leading-5">
          {purpose}
        </span>
        {nonEmpty(waits) && (
          <span className="text-destructive text-xs leading-5">{waits}</span>
        )}
      </div>

      {action}
    </div>
  );
}
