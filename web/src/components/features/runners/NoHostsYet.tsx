import { Server } from 'lucide-react';

import { AddHostLink } from '@/components/features/runners/AddHostLink';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { t } from '@/lib/i18n';

type NoHostsYetProps = {
  slug: string;
  adds: boolean;
};

export function NoHostsYet({ slug, adds }: NoHostsYetProps) {
  return (
    <Notice>
      <EmptyState
        icon={Server}
        title={t('runners.noHostsYet.noHostsYet')}
        action={
          adds && (
            <AddHostLink
              slug={slug}
              label={t('runners.noHostsYet.addTheFirstHost')}
            />
          )
        }
      >
        {adds
          ? t('runners.noHostsYet.addAHostToStart')
          : t('runners.noHostsYet.onlyWorkspaceOwnersAndAdmins')}
      </EmptyState>
    </Notice>
  );
}
