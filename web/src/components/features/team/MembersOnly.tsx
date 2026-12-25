import { Lock } from 'lucide-react';

import { EmptyState } from '@/components/shared/EmptyState';
import { t } from '@/lib/i18n';

type MembersOnlyProps = {
  title: string;
};

export function MembersOnly({ title }: MembersOnlyProps) {
  return (
    <EmptyState icon={Lock} title={title}>
      {t('team.membersOnly.pleaseAskATeamMember')}
    </EmptyState>
  );
}
