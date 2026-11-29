import type { ReactNode } from 'react';

import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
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
              <Button
                variant="default"
                disabled={pending || blocked !== null}
                aria-describedby={describedBy}
                onClick={() => onDecide('file')}
              >
                {fileLabelOf(pattern)}
              </Button>
            )}
          </DisabledReasonTooltip>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => onDecide('dismiss')}
          >
            Dismiss
          </Button>
        </>
      )}
      {children}
    </div>
  );
}
