import { MemoryCopyButton } from '@/components/features/inbox/memories/MemoryCopyButton';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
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
  blocked: string | null;
  bodyId: string;
  onAccept: () => void;
  onReject: () => void;
};

export function ProposedMemoryControls({
  memory,
  position,
  pending,
  blocked,
  bodyId,
  onAccept,
  onReject,
}: ProposedMemoryControlsProps) {
  const describedAs = (reasonId: string | undefined) =>
    reasonId === undefined ? bodyId : `${bodyId} ${reasonId}`;

  return (
    <DecisionControls>
      <DisabledReasonTooltip reason={blocked}>
        {(reasonId) => (
          <DecisionButton
            disabled={pending || blocked !== null || !dismissable(memory)}
            onClick={onReject}
            aria-label={t('inbox.proposedMemoryControls.dismissLabel', {
              position,
            })}
            aria-describedby={describedAs(reasonId)}
          >
            {t('inbox.proposedMemoryControls.dismiss')}
          </DecisionButton>
        )}
      </DisabledReasonTooltip>
      {undecided(memory) && (
        <DisabledReasonTooltip reason={blocked}>
          {(reasonId) => (
            <DecisionButton
              variant="default"
              disabled={pending || blocked !== null}
              onClick={onAccept}
              aria-label={
                memory.forgets
                  ? t('inbox.proposedMemoryControls.forgetLabel', { position })
                  : t('inbox.proposedMemoryControls.rememberLabel', {
                      position,
                    })
              }
              aria-describedby={describedAs(reasonId)}
            >
              {memory.forgets
                ? t('inbox.proposedMemoryControls.forget')
                : t('inbox.proposedMemoryControls.remember')}
            </DecisionButton>
          )}
        </DisabledReasonTooltip>
      )}
      {copyable(memory) && (
        <>
          <MemoryCopyButton
            text={memory.draft.hcl}
            label={t('inbox.proposedMemoryControls.copyHclLabel', {
              position,
            })}
          >
            {t('inbox.proposedMemoryControls.copyHcl')}
          </MemoryCopyButton>
          <MemoryCopyButton
            primary
            text={memory.draft.text}
            label={t('inbox.proposedMemoryControls.copyLabel', {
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
