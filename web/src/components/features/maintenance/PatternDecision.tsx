import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import {
  type Pattern,
  fileLabelOf,
  type PatternDecision as Decision,
  searchEndedOf,
  waitsForTeam,
} from '@/lib/maintenance';

export type PatternLink = {
  to: string;
  label: string;
};

type PatternDecisionProps = {
  pattern: Pattern;
  blocked: string | null;
  pending: boolean;
  onDecide: (decision: Decision) => void;
  // A link beside the decision, as a notice gives it. The notice then says why a search ended in its own points.
  link?: PatternLink;
};

export function PatternDecision({
  pattern,
  blocked,
  pending,
  onDecide,
  link,
}: PatternDecisionProps) {
  const waits = waitsForTeam(pattern);
  const searchEnded = searchEndedOf(pattern);
  // One primary action: filing, while the pattern waits and its last search did not just end without a change; else the link.
  const filesFirst = waits && searchEnded === null;

  if (!waits && link === undefined) {
    return null;
  }

  const file = (
    <DisabledReasonTooltip reason={blocked}>
      {(describedBy) => (
        <Button
          variant={filesFirst ? 'default' : 'outline'}
          disabled={pending || blocked !== null}
          aria-describedby={describedBy}
          onClick={() => onDecide('file')}
        >
          {fileLabelOf(pattern)}
        </Button>
      )}
    </DisabledReasonTooltip>
  );
  const dismiss = (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() => onDecide('dismiss')}
    >
      Dismiss
    </Button>
  );
  const linked = link && (
    <ButtonLink variant={filesFirst ? 'outline' : 'default'} to={link.to}>
      {link.label}
    </ButtonLink>
  );

  return (
    <div className="flex flex-col gap-3">
      {searchEnded !== null && link === undefined && (
        <p className="text-muted-foreground text-sm">{searchEnded}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {filesFirst ? (
          <>
            {file}
            {dismiss}
            {linked}
          </>
        ) : (
          <>
            {linked}
            {waits && (
              <>
                {dismiss}
                {file}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
