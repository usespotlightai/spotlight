import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import {
  type Pattern,
  fileLabelOf,
  type PatternDecision as Decision,
  backWithoutChangeOf,
  configFixUnappliedOf,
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

// Why the pattern is back with no change to the station. With a link, the notice says why a search ended, so only an unapplied fix shows.
function BackWithoutChange({
  pattern,
  linked,
}: {
  pattern: Pattern;
  linked: boolean;
}) {
  const note = linked
    ? configFixUnappliedOf(pattern)
    : backWithoutChangeOf(pattern);

  return note === null ? null : (
    <p className="text-muted-foreground text-sm">{note}</p>
  );
}

export function PatternDecision({
  pattern,
  blocked,
  pending,
  onDecide,
  link,
}: PatternDecisionProps) {
  const waits = waitsForTeam(pattern);
  // One primary action: filing, while the pattern waits and its last search or fix did not just end without a change to the station; else the link.
  const filesFirst = waits && backWithoutChangeOf(pattern) === null;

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
      <BackWithoutChange pattern={pattern} linked={link !== undefined} />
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
