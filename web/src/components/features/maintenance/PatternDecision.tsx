import { useState } from 'react';

import { FilePatternDialog } from '@/components/features/maintenance/FilePatternDialog';
import { PatternFailedFix } from '@/components/features/maintenance/PatternFailedFix';
import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import {
  type Pattern,
  fileLabelOf,
  failedFixOf,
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
};

export function PatternDecision({
  teamId,
  pattern,
  blocked,
  pending,
  onDecide,
  onFileTask,
}: PatternDecisionProps) {
  const [previewing, setPreviewing] = useState(false);
  const waits = waitsForTeam(pattern);

  if (!waits && !filesNow(pattern)) {
    return null;
  }

  // Filing is the one primary action, unless the last search or fix of the pattern failed.
  const filesFirst = !failedFixOf(pattern);

  const fileTask = async (task: PatternTaskEdit) => {
    await onFileTask(task);
    setPreviewing(false);
  };

  const file = (
    <DisabledReasonTooltip reason={blocked}>
      {(describedBy) => (
        <Button
          variant={filesFirst ? 'default' : 'outline'}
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
  );
  const dismiss = waits && (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() => onDecide('dismiss')}
    >
      Dismiss
    </Button>
  );

  return (
    <div className="flex flex-col gap-3">
      <PatternFailedFix pattern={pattern} />
      <div className="flex flex-wrap items-center gap-2">
        {file}
        {dismiss}
      </div>
      {filesTask(pattern) && (
        <FilePatternDialog
          teamId={teamId}
          patternId={pattern.id}
          open={previewing}
          onOpenChange={setPreviewing}
          onFile={fileTask}
        />
      )}
    </div>
  );
}
