import { Shapes } from 'lucide-react';
import type { ReactNode } from 'react';

import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { t } from '@/lib/i18n';

export function NoAgents({ action }: { action: ReactNode }) {
  return (
    <Notice>
      <EmptyState
        icon={Shapes}
        title={t('agents.agentsPage.empty')}
        action={action}
      >
        {t('agents.agentsPage.emptyDescription')}
      </EmptyState>
    </Notice>
  );
}
