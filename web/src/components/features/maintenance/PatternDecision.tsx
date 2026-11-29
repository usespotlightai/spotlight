import type { ReactNode } from 'react';

import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { PillButton } from '@/components/shared/PillButton';
import {
  type CorrectionPattern,
  fileLabelOf,
  type PatternDecision as Decision,
  waitsForTeam,
} from '@/lib/maintenance';

type PatternDecisionProps = {
  pattern: CorrectionPattern;
  blocked: string | null;
  pending: boolean;
  onDecide: (decision: Decision) => void;
  children?: ReactNode;
};

export function PatternDecision({
  pattern,
  blocked,
  pending,
  onDecide,
  children,
}: PatternDecisionProps) {
  const waits = waitsForTeam(pattern);

  if (!waits && children === undefined) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {waits && (
        <>
          <DisabledReasonTooltip reason={blocked}>
            {(describedBy) => (
              <PillButton
                variant="default"
                disabled={pending || blocked !== null}
                aria-describedby={describedBy}
                onClick={() => onDecide('file')}
              >
                {fileLabelOf(pattern)}
              </PillButton>
            )}
          </DisabledReasonTooltip>
          <PillButton disabled={pending} onClick={() => onDecide('dismiss')}>
            Dismiss
          </PillButton>
        </>
      )}
      {children}
    </div>
  );
}
