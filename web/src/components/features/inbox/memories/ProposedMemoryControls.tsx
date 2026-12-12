import { MemoryCopyButton } from '@/components/features/inbox/memories/MemoryCopyButton';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import {
  copyable,
  dismissable,
  type ProposedMemory,
  undecided,
} from '@/lib/memory';

type ProposedMemoryControlsProps = {
  memory: ProposedMemory;
  position: number;
  pending: boolean;
  bodyId: string;
  onAccept: () => void;
  onReject: () => void;
};

export function ProposedMemoryControls({
  memory,
  position,
  pending,
  bodyId,
  onAccept,
  onReject,
}: ProposedMemoryControlsProps) {
  const verb = memory.forgets ? 'Forget' : 'Remember';

  return (
    <DecisionControls>
      <DecisionButton
        disabled={pending || !dismissable(memory)}
        onClick={onReject}
        aria-label={`Dismiss memory ${position}`}
        aria-describedby={bodyId}
      >
        Dismiss
      </DecisionButton>
      {undecided(memory) && (
        <DecisionButton
          variant="default"
          disabled={pending}
          onClick={onAccept}
          aria-label={`${verb} memory ${position}`}
          aria-describedby={bodyId}
        >
          {verb}
        </DecisionButton>
      )}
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
