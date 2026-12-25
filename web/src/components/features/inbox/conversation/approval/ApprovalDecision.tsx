import { ApprovalApproveButton } from '@/components/features/inbox/conversation/approval/ApprovalApproveButton';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import type { Approval } from '@/lib/approval';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type ApprovalDecisionProps = {
  approval: Approval;
  pending: boolean;
  onlyFor?: string | null;
  keyed?: boolean;
  onApprove?: () => void;
  onDismiss?: () => void;
};

export function ApprovalDecision({
  approval,
  pending,
  onlyFor = null,
  keyed = false,
  onApprove,
  onDismiss,
}: ApprovalDecisionProps) {
  return (
    <DecisionControls>
      <DecisionButton
        disabled={pending || !onDismiss}
        onClick={onDismiss}
        aria-label={t('inbox.approvalDecision.dismissName', {
          name: approval.name,
        })}
      >
        {t('inbox.approvalDecision.dismiss')}
      </DecisionButton>
      <ApprovalApproveButton
        approval={approval}
        disabled={pending || !onApprove}
        disabledBecause={
          nonEmpty(onlyFor)
            ? t('inbox.approvalDecision.onlyOnlyForCanApproveThis', { onlyFor })
            : null
        }
        keyed={keyed}
        onApprove={onApprove}
      />
    </DecisionControls>
  );
}
