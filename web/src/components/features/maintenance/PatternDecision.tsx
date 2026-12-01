import { type ReactNode, useState } from 'react';

import { FilePatternDialog } from '@/components/features/maintenance/FilePatternDialog';
import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import {
  type Pattern,
  fileLabelOf,
  filesNow,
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
  const fileable = waits || filesNow(pattern);

  if (!fileable && children === undefined) {
    return null;
  }

  const fileTask = async (task: PatternTaskEdit) => {
    await onFileTask(task);
    setPreviewing(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {fileable && (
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
          {waits && (
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => onDecide('dismiss')}
            >
              Dismiss
            </Button>
          )}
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
