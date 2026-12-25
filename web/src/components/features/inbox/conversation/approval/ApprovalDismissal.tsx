import { DecisionButton } from '@/components/shared/DecisionButton';
import { FieldInput } from '@/components/shared/form/FieldInput';
import type { Approval } from '@/lib/approval';
import { t } from '@/lib/i18n';

type ApprovalDismissalProps = {
  approval: Approval;
  pending: boolean;
  reason: string;
  onReason: (reason: string) => void;
  onDismiss: () => void;
  onCancel: () => void;
};

export function ApprovalDismissal({
  approval,
  pending,
  reason,
  onReason,
  onDismiss,
  onCancel,
}: ApprovalDismissalProps) {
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
        disabled={pending}
        onChange={(event) => onReason(event.target.value)}
        placeholder={t('inbox.approvalDismissal.tellTheAgentWhyOptional')}
        aria-label={t('inbox.approvalDismissal.whyDismissName', {
          name: approval.name,
        })}
        className="h-6 w-auto min-w-0 flex-1 border-0 bg-transparent px-0"
      />
      <DecisionButton type="button" disabled={pending} onClick={onCancel}>
        {t('inbox.approvalDismissal.cancel')}
      </DecisionButton>
      <DecisionButton
        type="submit"
        variant="default"
        disabled={pending}
        aria-label={t('inbox.approvalDismissal.dismissName', {
          name: approval.name,
        })}
      >
        {t('inbox.approvalDismissal.dismiss')}
      </DecisionButton>
    </form>
  );
}
