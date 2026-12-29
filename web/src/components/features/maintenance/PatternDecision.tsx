import { useState } from 'react';

import { FilePatternDialog } from '@/components/features/maintenance/FilePatternDialog';
import { PatternFailedFix } from '@/components/features/maintenance/PatternFailedFix';
import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import {
  type Pattern,
  fileLabelOf,
  failedFixOf,
  filesNow,
  filesTask,
  type PatternDecision as Decision,
  searchRouteOf,
  settlesByItself,
  type PatternTaskEdit,
  waitsForTeam,
} from '@/lib/maintenance';

type PatternDecisionProps = {
  teamId: string;
  pattern: Pattern;
  blocked: string | null;
  dismissBlocked: string | null;
  offered: boolean;
  pending: boolean;
  onDecide: (decision: Decision) => void;
  onFileTask: (task: PatternTaskEdit) => Promise<unknown>;
};

export function PatternDecision({
  teamId,
  pattern,
  blocked,
  dismissBlocked,
  offered,
  pending,
  onDecide,
  onFileTask,
}: PatternDecisionProps) {
  const [previewing, setPreviewing] = useState(false);
  const waits = waitsForTeam(pattern);
  const dismissable = waits || settlesByItself(pattern);
  const fileLabel =
    offered && (waits || filesNow(pattern)) ? fileLabelOf(pattern) : null;

  if (!dismissable && fileLabel === null) {
    return null;
  }

  const filesFirst = !failedFixOf(pattern);
  const searchRoute = searchRouteOf(pattern);

  const fileTask = async (task: PatternTaskEdit) => {
    await onFileTask(task);
    setPreviewing(false);
  };

  const file = fileLabel !== null && (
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
          {fileLabel}
        </Button>
      )}
    </DisabledReasonTooltip>
  );
  const dismiss = dismissable && (
    <DisabledReasonTooltip reason={dismissBlocked}>
      {(describedBy) => (
        <Button
          variant="outline"
          disabled={pending || dismissBlocked !== null}
          aria-describedby={describedBy}
          onClick={() => onDecide('dismiss')}
        >
          {t('maintenance.patternDecision.dismiss')}
        </Button>
      )}
    </DisabledReasonTooltip>
  );

  return (
    <div className="flex flex-col gap-3">
      <PatternFailedFix teamId={teamId} pattern={pattern} />
      {searchRoute !== null && (
        <p className="text-muted-foreground text-sm">{searchRoute}</p>
      )}
      {pattern.waitingReason !== null && (
        <p className="text-muted-foreground text-sm">{pattern.waitingReason}</p>
      )}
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
