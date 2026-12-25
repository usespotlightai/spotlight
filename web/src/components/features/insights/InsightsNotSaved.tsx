import { CloudOff } from 'lucide-react';

import { EmptyState } from '@/components/shared/EmptyState';
import { t } from '@/lib/i18n';

export function InsightsNotSaved() {
  return (
    <EmptyState
      icon={CloudOff}
      title={t('insights.insightsNotSaved.notSavedInThisBrowser')}
      className="mx-auto mt-16"
    >
      {t('insights.insightsNotSaved.theseNumbersLoadWhenThe')}
    </EmptyState>
  );
}
