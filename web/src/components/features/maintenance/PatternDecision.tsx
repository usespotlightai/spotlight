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
  searchRouteOf,
  type PatternTaskEdit,
  waitsForTeam,
} from '@/lib/maintenance';

type PatternDecisionProps = {
  teamId: string;
  pattern: Pattern;
  blocked: string | null;
  configChange?: string | null;
  pending: boolean;
  onDecide: (decision: Decision) => void;
  onFileTask: (task: PatternTaskEdit) => Promise<unknown>;
};

export function PatternDecision({
  teamId,
  pattern,
  blocked,
  configChange = null,
  pending,
  onDecide,
  onFileTask,
}: PatternDecisionProps) {
  const [previewing, setPreviewing] = useState(false);
  const waits = waitsForTeam(pattern);

  if (!waits && !filesNow(pattern)) {
    return null;
  }

  const filesFirst = !failedFixOf(pattern);
  const searchRoute = searchRouteOf(pattern);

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
  const waiting = waits && (
    <WaitingActions
      fixesInConfig={pattern.fixesInConfig}
      pending={pending}
      onDecide={onDecide}
    />
  );

  return (
    <div className="flex flex-col gap-3">
      <PatternFailedFix pattern={pattern} />
      {searchRoute !== null && (
        <p className="text-muted-foreground text-sm">{searchRoute}</p>
      )}
      {waits && pattern.fixesInConfig && configChange !== null && (
        <p className="text-muted-foreground text-sm">{configChange}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {file}
        {waiting}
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

type WaitingActionsProps = {
  fixesInConfig: boolean;
  pending: boolean;
  onDecide: (decision: Decision) => void;
};

function WaitingActions({
  fixesInConfig,
  pending,
  onDecide,
}: WaitingActionsProps) {
  return (
    <>
      {fixesInConfig && (
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => onDecide('fixed-in-config')}
        >
          Fixed in the station config
        </Button>
      )}
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => onDecide('dismiss')}
      >
        Dismiss
      </Button>
    </>
  );
}
