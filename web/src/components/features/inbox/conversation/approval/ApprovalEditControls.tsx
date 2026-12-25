import { ApprovalApproveButton } from '@/components/features/inbox/conversation/approval/ApprovalApproveButton';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import type { Approval } from '@/lib/approval';
import { t } from '@/lib/i18n';

type ApprovalEditControlsProps = {
  approval: Approval;
  pending: boolean;
  blank: boolean;
  keyed: boolean;
  onApprove: () => void;
  onCancel: () => void;
};

export function ApprovalEditControls({
  approval,
  pending,
  blank,
  keyed,
  onApprove,
  onCancel,
}: ApprovalEditControlsProps) {
  return (
    <DecisionControls>
      <DecisionButton disabled={pending} onClick={onCancel}>
        {t('inbox.approvalEditControls.cancel')}
      </DecisionButton>
      <ApprovalApproveButton
        approval={approval}
        disabled={pending || blank}
        disabledBecause={
          blank ? t('inbox.approvalEditControls.fillInEveryInputTo') : null
        }
        keyed={keyed}
        onApprove={onApprove}
      />
    </DecisionControls>
  );
}
