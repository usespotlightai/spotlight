import { MemoryCopyButton } from '@/components/features/inbox/memories/MemoryCopyButton';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { t } from '@/lib/i18n';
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
  return (
    <DecisionControls>
      <DecisionButton
        disabled={pending || !dismissable(memory)}
        onClick={onReject}
        aria-label={t('inbox.proposedMemoryControls.dismissMemoryPosition', {
          position,
        })}
        aria-describedby={bodyId}
      >
        {t('inbox.proposedMemoryControls.dismiss')}
      </DecisionButton>
      {undecided(memory) && (
        <DecisionButton
          variant="default"
          disabled={pending}
          onClick={onAccept}
          aria-label={
            memory.forgets
              ? t('inbox.proposedMemoryControls.forgetMemory', { position })
              : t('inbox.proposedMemoryControls.rememberMemory', { position })
          }
          aria-describedby={bodyId}
        >
          {memory.forgets
            ? t('inbox.proposedMemoryControls.forget')
            : t('inbox.proposedMemoryControls.remember')}
        </DecisionButton>
      )}
      {copyable(memory) && (
        <>
          <MemoryCopyButton
            text={memory.draft.hcl}
            label={t('inbox.proposedMemoryControls.copyMemoryPositionAsHCL', {
              position,
            })}
          >
            {t('inbox.proposedMemoryControls.copyAsHCL')}
          </MemoryCopyButton>
          <MemoryCopyButton
            primary
            text={memory.draft.text}
            label={t('inbox.proposedMemoryControls.copyTheFileOfMemory', {
              position,
            })}
          >
            {t('inbox.proposedMemoryControls.copy')}
          </MemoryCopyButton>
        </>
      )}
    </DecisionControls>
  );
}
