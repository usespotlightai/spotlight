import { Pencil, Undo2 } from 'lucide-react';
import { use } from 'react';

import { CopyIconAction } from '@/components/shared/CopyIconAction';
import { IconAction } from '@/components/shared/IconAction';
import { DockedContext } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';

type DecisionActionsProps = {
  copy: { text: string; label: string };
  editLabel: string;
  pending: boolean;
  onEdit?: () => void;
  restoreLabel?: string;
  onRestore?: () => void;
};

export function DecisionActions({
  copy,
  editLabel,
  pending,
  onEdit,
  restoreLabel,
  onRestore,
}: DecisionActionsProps) {
  const docked = use(DockedContext) !== null;

  return (
    <div className="flex items-center gap-0.5">
      {onRestore && (
        <IconAction
          label={restoreLabel ?? t('shared.decisionActions.restore')}
          tip={t('shared.decisionActions.restore')}
          disabled={pending}
          focusNext
          onClick={onRestore}
        >
          <Undo2 />
        </IconAction>
      )}

      {onEdit && (
        <IconAction
          label={editLabel}
          tip={t('shared.decisionActions.edit')}
          disabled={pending}
          onClick={onEdit}
        >
          <Pencil />
        </IconAction>
      )}

      {!docked && <CopyIconAction text={copy.text} label={copy.label} />}
    </div>
  );
}
