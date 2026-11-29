import { WithTooltip } from '@/components/shared/WithTooltip';
import {
  type ChangeMeasureOutcome,
  measureNote,
  type ShownVerdict,
  shownVerdictOf,
} from '@/lib/config-change-outcomes';
import { cn } from '@/lib/utils';

const VERDICT_TONES: Readonly<Record<ShownVerdict, string>> = {
  better: 'font-medium text-outcome-done',
  worse: 'font-medium text-destructive',
  'no-clear-difference': 'text-muted-foreground',
  'not-compared': 'text-muted-foreground',
};

type OutcomeVerdictProps = {
  measure: ChangeMeasureOutcome;
  windowRuns: number;
};

export function OutcomeVerdict({ measure, windowRuns }: OutcomeVerdictProps) {
  const shown = shownVerdictOf(measure);

  return (
    <WithTooltip tooltip={measureNote(measure, windowRuns)}>
      <span
        data-verdict={shown.verdict}
        className={cn('whitespace-nowrap', VERDICT_TONES[shown.verdict])}
      >
        {shown.label}
      </span>
    </WithTooltip>
  );
}
