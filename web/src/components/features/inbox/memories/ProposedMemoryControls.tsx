import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';

type ProposedMemoryControlsProps = {
  position: number;
  pending: boolean;
  editing: boolean;
  ready: boolean;
  bodyId: string;
  approvalShown: boolean;
  onApprove?: () => void;
  onReject?: () => void;
  onCancel: () => void;
};

export function ProposedMemoryControls({
  position,
  pending,
  editing,
  ready,
  bodyId,
  approvalShown,
  onApprove,
  onReject,
  onCancel,
}: ProposedMemoryControlsProps) {
  return (
    <DecisionControls>
      {editing ? (
        <DecisionButton disabled={pending} onClick={onCancel}>
          Cancel
        </DecisionButton>
      ) : (
        <DecisionButton
          disabled={pending || !onReject}
          onClick={onReject}
          aria-label={`Dismiss memory ${position}`}
          aria-describedby={bodyId}
        >
          Dismiss
        </DecisionButton>
      )}
      {approvalShown && (
        <DecisionButton
          variant="default"
          data-focus-next
          disabled={pending || !ready || !onApprove}
          onClick={onApprove}
          aria-label={
            editing
              ? `Approve memory ${position} as edited`
              : `Approve memory ${position}`
          }
          aria-describedby={bodyId}
        >
          Approve
        </DecisionButton>
      )}
    </DecisionControls>
  );
}
