import { OutcomeVerdict } from '@/components/features/insights/changes/OutcomeVerdict';
import { ComparisonTable } from '@/components/features/insights/ComparisonTable';
import { WithTooltip } from '@/components/shared/WithTooltip';
import {
  comparedWithNote,
  type ConfigChangeOutcome,
  formatMeasureValue,
  measureLabel,
  notComparedNote,
  SUPERSEDED_NOTE,
  windowLabel,
} from '@/lib/config-change-outcomes';

type ConfigChangeOutcomeViewProps = {
  outcome: ConfigChangeOutcome | null;
};

function WindowLine({
  label,
  outcome,
  note,
}: {
  label: string;
  outcome: ConfigChangeOutcome;
  note?: string;
}) {
  const runs = (
    <span className="text-foreground tabular-nums">{windowLabel(outcome)}</span>
  );

  return (
    <p className="text-muted-foreground text-xs leading-5">
      {`${label} `}
      {note === undefined ? (
        runs
      ) : (
        <WithTooltip tooltip={note}>{runs}</WithTooltip>
      )}
    </p>
  );
}

export function ConfigChangeOutcomeView({
  outcome,
}: ConfigChangeOutcomeViewProps) {
  if (outcome === null) {
    return (
      <p className="text-muted-foreground text-xs leading-5">
        No outcome on record for this change.
      </p>
    );
  }

  switch (outcome.window) {
    case 'collecting':
      return <WindowLine label="Collected" outcome={outcome} />;
    case 'superseded':
      return (
        <WindowLine
          label="No verdict. A newer change replaced it after"
          outcome={outcome}
          note={SUPERSEDED_NOTE}
        />
      );
    case 'closed':
      return <ClosedOutcome outcome={outcome} />;
  }
}

function ClosedOutcome({ outcome }: { outcome: ConfigChangeOutcome }) {
  return (
    <div className="flex flex-col gap-1">
      <ComparisonTable
        label="Outcome of the change"
        slot="config-change-outcome"
        oneLabel="Before"
        otherLabel="After"
        lastLabel="Verdict"
        rows={outcome.measures.map((measure) => ({
          id: measure.measure,
          label: measureLabel(measure),
          one: formatMeasureValue(measure, measure.before),
          other: formatMeasureValue(measure, measure.after),
          last: (
            <OutcomeVerdict measure={measure} windowRuns={outcome.windowRuns} />
          ),
        }))}
      />
      <p
        data-slot="outcome-compared-with"
        className="text-muted-foreground text-xs leading-5"
      >
        {notComparedNote(outcome) ?? comparedWithNote(outcome)}
      </p>
    </div>
  );
}
