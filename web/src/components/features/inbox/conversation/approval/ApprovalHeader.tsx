import { DecisionActions } from '@/components/shared/DecisionActions';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import {
  type Approval,
  copyText,
  editable,
  statusOf,
  titleOf,
} from '@/lib/approval';
import { t } from '@/lib/i18n';

type ApprovalHeaderProps = {
  approval: Approval;
  pending: boolean;
  outdated: boolean;
  acting: boolean;
  onEdit?: () => void;
};

export function ApprovalHeader({
  approval,
  pending,
  outdated,
  acting,
  onEdit,
}: ApprovalHeaderProps) {
  return (
    <DecisionHeader
      className="items-start"
      title={
        <DecisionTitle wraps status={statusOf(approval, outdated)}>
          {titleOf(approval, outdated)}
        </DecisionTitle>
      }
      trailing={
        acting && (
          <DecisionActions
            copy={{
              text: copyText(approval),
              label: t('inbox.approvalHeader.copy', {
                name: approval.name,
              }),
            }}
            editLabel={t('inbox.approvalHeader.edit', {
              name: approval.name,
            })}
            pending={pending}
            onEdit={editable(approval) ? onEdit : undefined}
          />
        )
      }
    />
  );
}
