import { ApprovalDecision } from '@/components/features/inbox/conversation/approval/ApprovalDecision';
import { ApprovalDismissal } from '@/components/features/inbox/conversation/approval/ApprovalDismissal';
import { ApprovalEditControls } from '@/components/features/inbox/conversation/approval/ApprovalEditControls';
import type { Approval, ApprovalAnswer } from '@/lib/approval';
import type {
  ApprovalCard,
  ApprovalCardEvent,
} from '@/lib/approval-card-machine';
import { nonEmpty } from '@/lib/non-empty';

type ApprovalControlsProps = {
  approval: Approval;
  card: ApprovalCard;
  pending: boolean;
  onlyFor: string | null;
  blank: boolean;
  keyed: boolean;
  onEvent: (event: ApprovalCardEvent) => void;
  onApproveEdited: () => void;
  onDecide?: (answer: ApprovalAnswer) => void;
};

export function ApprovalControls({
  approval,
  card,
  pending,
  onlyFor,
  blank,
  keyed,
  onEvent,
  onApproveEdited,
  onDecide,
}: ApprovalControlsProps) {
  if (!onDecide) {
    return null;
  }

  switch (card.mode) {
    case 'editing':
      return (
        <ApprovalEditControls
          approval={approval}
          pending={pending}
          blank={blank}
          keyed={keyed}
          onApprove={onApproveEdited}
          onCancel={() => onEvent({ type: 'cancel' })}
        />
      );
    case 'dismissing':
      return (
        <ApprovalDismissal
          approval={approval}
          pending={pending}
          reason={card.reason}
          onReason={(reason) => onEvent({ type: 'reasoned', reason })}
          onDismiss={() => onDecide({ approve: false, body: card.reason })}
          onCancel={() => onEvent({ type: 'cancel' })}
        />
      );
    case 'viewing':
      return (
        <ApprovalDecision
          approval={approval}
          pending={pending}
          onlyFor={onlyFor}
          keyed={keyed}
          onApprove={
            nonEmpty(onlyFor)
              ? undefined
              : () => onDecide({ approve: true, body: '' })
          }
          onDismiss={() => onEvent({ type: 'dismiss' })}
        />
      );
  }
}
