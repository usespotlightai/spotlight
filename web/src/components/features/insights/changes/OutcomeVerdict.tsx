import { WithTooltip } from '@/components/shared/WithTooltip';
import {
  type ChangeMeasureOutcome,
  type ChangeVerdict,
  measureNote,
  verdictLabel,
} from '@/lib/config-change-outcomes';
import { cn } from '@/lib/utils';

const VERDICT_TONES: Readonly<Record<ChangeVerdict, string>> = {
  better: 'text-outcome-done',
  worse: 'text-destructive',
  'no-clear-difference': 'text-muted-foreground',
};

type OutcomeVerdictProps = {
  measure: ChangeMeasureOutcome;
  verdict: ChangeVerdict;
  windowRuns: number;
};

export function OutcomeVerdict({
  measure,
  verdict,
  windowRuns,
}: OutcomeVerdictProps) {
  return (
    <WithTooltip tooltip={measureNote(measure, windowRuns)}>
      <span
        data-verdict={verdict}
        className={cn('whitespace-nowrap', VERDICT_TONES[verdict])}
      >
        {verdictLabel(verdict)}
      </span>
    </WithTooltip>
  );
}
