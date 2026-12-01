import { type ReactNode, useState } from 'react';

import { FilePatternDialog } from '@/components/features/maintenance/FilePatternDialog';
import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import {
  type Pattern,
  fileLabelOf,
  filesTask,
  type PatternDecision as Decision,
  type PatternTaskEdit,
  waitsForTeam,
} from '@/lib/maintenance';

type PatternDecisionProps = {
  teamId: string;
  pattern: Pattern;
  blocked: string | null;
  pending: boolean;
  onDecide: (decision: Decision) => void;
  onFileTask: (task: PatternTaskEdit) => Promise<unknown>;
  children?: ReactNode;
};

export function PatternDecision({
  teamId,
  pattern,
  blocked,
  pending,
  onDecide,
  onFileTask,
  children,
}: PatternDecisionProps) {
  const [previewing, setPreviewing] = useState(false);
  const waits = waitsForTeam(pattern);

  if (!waits && children === undefined) {
    return null;
  }

  const fileTask = async (task: PatternTaskEdit) => {
    await onFileTask(task);
    setPreviewing(false);
  };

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
                onClick={() =>
                  filesTask(pattern) ? setPreviewing(true) : onDecide('file')
                }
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
          {filesTask(pattern) && (
            <FilePatternDialog
              teamId={teamId}
              patternId={pattern.id}
              open={previewing}
              onOpenChange={setPreviewing}
              onFile={fileTask}
            />
          )}
        </>
      )}
      {children}
    </div>
  );
}
