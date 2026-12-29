import { Trash2 } from 'lucide-react';

import { RowActions } from '@/components/shared/RowActions';
import { t } from '@/lib/i18n';

type TokenActionsProps = {
  name: string;
  onRevoke: () => void;
};

export function TokenActions({ name, onRevoke }: TokenActionsProps) {
  return (
    <RowActions
      label={t('tokens.tokenActions.label', { name })}
      actions={[
        {
          label: t('tokens.tokenActions.revokeToken'),
          icon: Trash2,
          onSelect: onRevoke,
        },
      ]}
    />
  );
}
