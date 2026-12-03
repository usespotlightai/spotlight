import { use } from 'react';

import { ApprovalAction } from '@/components/features/inbox/conversation/approval/ApprovalAction';
import { ApprovalControls } from '@/components/features/inbox/conversation/approval/ApprovalControls';
import { ApprovalHeader } from '@/components/features/inbox/conversation/approval/ApprovalHeader';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { useApprovalCard } from '@/hooks/useApprovalCard';
import { useApproveKey } from '@/hooks/useApproveKey';
import {
  type Approval,
  type ApprovalAnswer,
  approvedOnlyBy,
  blanked,
  differs,
  statusOf,
} from '@/lib/approval';
import { editsOf } from '@/lib/approval-card-machine';
import { DockedContext } from '@/lib/decision-tray';
import { nonEmpty } from '@/lib/non-empty';

type ApprovalCardProps = {
  approval: Approval;
  viewerId?: string | null;
  pending: boolean;
  outdated?: boolean;
  onDecide?: (answer: ApprovalAnswer) => void;
};

export function ApprovalCard({
  approval,
  viewerId = null,
  pending,
  outdated = false,
  onDecide,
}: ApprovalCardProps) {
  const deciding = approval.status === 'pending' ? onDecide : undefined;
  const [card, dispatch] = useApprovalCard(
    approval.status,
    deciding !== undefined,
  );
  const { mode } = card;
  const edits = editsOf(card);
  const changed = differs(approval.inputs, edits);
  const onlyFor = approvedOnlyBy(approval, viewerId);
  const blank = blanked(approval.inputs, edits);

  const approveEdited = () =>
    deciding?.({
      approve: true,
      body: '',
      inputs: changed
        ? approval.inputs.map((input) => ({
            name: input.name,
            value: edits[input.name] ?? input.value,
          }))
        : undefined,
    });

  const { handlers, keyed } = useApproveKey({
    mode,
    docked: use(DockedContext)?.active ?? false,
    ready: Boolean(deciding) && !pending,
    blank,
    onlyFor,
    onApprove: () => deciding?.({ approve: true, body: '' }),
    onApproveEdited: approveEdited,
  });

  return (
    <div className="flex flex-col gap-2" {...handlers}>
      <DecisionCard
        aria-label={approval.name}
        className={
          statusOf(approval, outdated) === 'dismissed'
            ? 'opacity-70'
            : undefined
        }
      >
        <ApprovalHeader
          approval={approval}
          pending={pending}
          outdated={outdated}
          acting={mode === 'viewing'}
          onEdit={
            deciding && !nonEmpty(onlyFor)
              ? () => dispatch({ type: 'edit' })
              : undefined
          }
        />

        <ApprovalAction
          approval={approval}
          editing={
            card.mode === 'editing'
              ? {
                  edits: card.edits,
                  disabled: pending,
                  onEdit: (name, value) =>
                    dispatch({ type: 'changed', name, value }),
                }
              : undefined
          }
        />

        <ApprovalControls
          approval={approval}
          card={card}
          pending={pending}
          onlyFor={onlyFor}
          blank={blank}
          keyed={keyed}
          onEvent={dispatch}
          onApproveEdited={approveEdited}
          onDecide={deciding}
        />
      </DecisionCard>
    </div>
  );
}
