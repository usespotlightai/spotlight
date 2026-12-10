import { MemoryCopyButton } from '@/components/features/inbox/memories/MemoryCopyButton';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { copyable, type ProposedMemory, undecided } from '@/lib/memory';

type ProposedMemoryControlsProps = {
  memory: ProposedMemory;
  position: number;
  pending: boolean;
  bodyId: string;
  onReject: () => void;
};

export function ProposedMemoryControls({
  memory,
  position,
  pending,
  bodyId,
  onReject,
}: ProposedMemoryControlsProps) {
  return (
    <DecisionControls>
      <DecisionButton
        disabled={pending || !undecided(memory)}
        onClick={onReject}
        aria-label={`Dismiss memory ${position}`}
        aria-describedby={bodyId}
      >
        Dismiss
      </DecisionButton>
      {copyable(memory) && (
        <>
          <MemoryCopyButton
            text={memory.draft.hcl}
            label={`Copy memory ${position} as HCL`}
          >
            Copy as HCL
          </MemoryCopyButton>
          <MemoryCopyButton
            primary
            text={memory.draft.text}
            label={`Copy the file of memory ${position}`}
          >
            Copy
          </MemoryCopyButton>
        </>
      )}
    </DecisionControls>
  );
}
