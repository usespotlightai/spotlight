import { useState } from 'react';

import { FilePatternDialog } from '@/components/features/maintenance/FilePatternDialog';
import { PatternFailedFix } from '@/components/features/maintenance/PatternFailedFix';
import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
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

export type PatternLink = {
  to: string;
  label: string;
};

export type PatternExternalLink = {
  url: string;
  label: string;
};

type PatternDecisionProps = {
  teamId: string;
  pattern: Pattern;
  blocked: string | null;
  configChange?: string | null;
  pending: boolean;
  onDecide: (decision: Decision) => void;
  onFileTask: (task: PatternTaskEdit) => Promise<unknown>;
  // A link beside the decision, as a notice gives it. The notice then says why a search ended, or why the fix was reverted, in its own points.
  link?: PatternLink;
  // A link out of Spotlight that the notice gives, such as the revert of the pattern's fix.
  externalLink?: PatternExternalLink | null;
};

export function PatternDecision({
  teamId,
  pattern,
  blocked,
  configChange = null,
  pending,
  onDecide,
  onFileTask,
  link,
  externalLink = null,
}: PatternDecisionProps) {
  const [previewing, setPreviewing] = useState(false);
  const waits = waitsForTeam(pattern);
  const fileable = waits || filesNow(pattern);
  // One primary action: filing, while the pattern can be filed and its last search or fix did not just fail; else the link.
  const filesFirst = fileable && !failedFixOf(pattern);

  if (!fileable && link === undefined) {
    return null;
  }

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
  const linked = link && (
    <PatternLinks
      link={link}
      externalLink={externalLink}
      primary={!filesFirst}
    />
  );

  return (
    <div className="flex flex-col gap-3">
      <PatternFailedFix pattern={pattern} linked={link !== undefined} />
      {waits && pattern.fixesInConfig && configChange !== null && (
        <p className="text-muted-foreground text-sm">{configChange}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {filesFirst ? (
          <>
            {file}
            {waiting}
            {linked}
          </>
        ) : (
          <>
            {linked}
            {fileable && (
              <>
                {waiting}
                {file}
              </>
            )}
          </>
        )}
      </div>
      {fileable && filesTask(pattern) && (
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

type PatternLinksProps = {
  link: PatternLink;
  externalLink: PatternExternalLink | null;
  primary: boolean;
};

function PatternLinks({ link, externalLink, primary }: PatternLinksProps) {
  return (
    <>
      <ButtonLink variant={primary ? 'default' : 'outline'} to={link.to}>
        {link.label}
      </ButtonLink>
      {externalLink && (
        <ButtonLink variant="outline" href={externalLink.url}>
          {externalLink.label}
        </ButtonLink>
      )}
    </>
  );
}
