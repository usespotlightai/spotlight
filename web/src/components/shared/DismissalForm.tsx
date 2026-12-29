import { DecisionButton } from '@/components/shared/DecisionButton';
import { FieldInput } from '@/components/shared/form/FieldInput';
import { t } from '@/lib/i18n';

type DismissalFormProps = {
  name: string;
  pending: boolean;
  reason: string;
  maxLength?: number;
  onReason: (reason: string) => void;
  onDismiss: () => void;
  onCancel: () => void;
};

export function DismissalForm({
  name,
  pending,
  reason,
  maxLength,
  onReason,
  onDismiss,
  onCancel,
}: DismissalFormProps) {
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        onDismiss();
      }}
    >
      <FieldInput
        autoFocus
        value={reason}
        maxLength={maxLength}
        disabled={pending}
        onChange={(event) => onReason(event.target.value)}
        placeholder={t('common.dismissalForm.reasonPlaceholder')}
        aria-label={t('common.dismissalForm.reasonLabel', {
          name,
        })}
        className="h-6 w-auto min-w-0 flex-1 border-0 bg-transparent px-0"
      />
      <DecisionButton type="button" disabled={pending} onClick={onCancel}>
        {t('common.action.cancel')}
      </DecisionButton>
      <DecisionButton
        type="submit"
        variant="default"
        disabled={pending}
        aria-label={t('common.dismissalForm.dismissLabel', {
          name,
        })}
      >
        {t('common.dismissalForm.dismiss')}
      </DecisionButton>
    </form>
  );
}
