import { use, useState } from 'react';

import { ApprovalAction } from '@/components/features/inbox/conversation/approval/ApprovalAction';
import { ApprovalControls } from '@/components/features/inbox/conversation/approval/ApprovalControls';
import { ApprovalHeader } from '@/components/features/inbox/conversation/approval/ApprovalHeader';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { useApproveKey } from '@/hooks/useApproveKey';
import {
  type Approval,
  type ApprovalAnswer,
  type ApprovalMode,
  approvedOnlyBy,
  blanked,
  differs,
  statusOf,
} from '@/lib/approval';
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
  const [mode, setMode] = useState<ApprovalMode>('viewing');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const deciding = approval.status === 'pending' ? onDecide : undefined;
  const changed = differs(approval.inputs, edits);
  const onlyFor = approvedOnlyBy(approval, viewerId);
  const blank = blanked(approval.inputs, edits);

  const toMode = (next: ApprovalMode) => {
    if (next === 'viewing') {
      setEdits({});
      setReason('');
    }
    setMode(next);
  };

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
          acting={!deciding || mode === 'viewing'}
          onEdit={
            deciding && !nonEmpty(onlyFor)
              ? () => setMode('editing')
              : undefined
          }
        />

        <ApprovalAction
          approval={approval}
          editing={
            deciding && mode === 'editing'
              ? {
                  edits,
                  disabled: pending,
                  onEdit: (name, value) =>
                    setEdits((was) => ({ ...was, [name]: value })),
                }
              : undefined
          }
        />

        <ApprovalControls
          approval={approval}
          mode={mode}
          pending={pending}
          onlyFor={onlyFor}
          blank={blank}
          keyed={keyed}
          reason={reason}
          onReason={setReason}
          onMode={toMode}
          onApproveEdited={approveEdited}
          onDecide={deciding}
        />
      </DecisionCard>
    </div>
  );
}
