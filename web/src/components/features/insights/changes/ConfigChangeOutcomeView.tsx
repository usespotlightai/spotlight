import { OutcomeVerdict } from '@/components/features/insights/changes/OutcomeVerdict';
import { WithTooltip } from '@/components/shared/WithTooltip';
import {
  COLLECTING_NOTE,
  type ConfigChangeOutcome,
  formatMeasureValue,
  measureLabel,
  SUPERSEDED_NOTE,
  windowLabel,
} from '@/lib/config-change-outcomes';

type ConfigChangeOutcomeViewProps = {
  outcome: ConfigChangeOutcome | null;
};

function WindowLine({
  label,
  note,
  outcome,
}: {
  label: string;
  note: string;
  outcome: ConfigChangeOutcome;
}) {
  return (
    <p className="text-sm">
      <span className="text-muted-foreground">{label} </span>
      <WithTooltip tooltip={note}>
        <span className="text-foreground tabular-nums">
          {windowLabel(outcome)}
        </span>
      </WithTooltip>
    </p>
  );
}

function MeasuresTable({ outcome }: { outcome: ConfigChangeOutcome }) {
  const judged = outcome.window === 'closed';

  return (
    <table
      aria-label="Outcome of the change"
      data-slot="config-change-outcome"
      className="w-full text-xs"
    >
      <thead>
        <tr className="text-left text-muted-foreground">
          <th scope="col" className="py-1 font-normal">
            <span className="sr-only">Measure</span>
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            Before
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            After
          </th>
          {judged && (
            <th scope="col" className="py-1 pl-3 text-right font-normal">
              Verdict
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {outcome.measures.map((measure) => (
          <tr key={measure.measure} className="border-border border-t-[0.5px]">
            <th
              scope="row"
              className="py-1.5 text-left font-normal text-muted-foreground"
            >
              {measureLabel(measure)}
            </th>
            <td className="py-1.5 text-right text-foreground tabular-nums">
              {formatMeasureValue(measure, measure.before)}
            </td>
            <td className="py-1.5 text-right text-foreground tabular-nums">
              {formatMeasureValue(measure, measure.after)}
            </td>
            {judged && (
              <td data-slot="verdict" className="py-1.5 pl-3 text-right">
                {measure.verdict && (
                  <OutcomeVerdict
                    measure={measure}
                    verdict={measure.verdict}
                    windowRuns={outcome.windowRuns}
                  />
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ConfigChangeOutcomeView({
  outcome,
}: ConfigChangeOutcomeViewProps) {
  if (outcome === null) {
    return (
      <p className="text-muted-foreground text-sm">
        No outcome on record for this change.
      </p>
    );
  }

  switch (outcome.window) {
    case 'collecting':
      return (
        <WindowLine
          label="Collecting"
          note={COLLECTING_NOTE}
          outcome={outcome}
        />
      );
    case 'superseded':
      return (
        <div className="flex flex-col gap-1">
          <WindowLine
            label="Cut short by a newer change at"
            note={SUPERSEDED_NOTE}
            outcome={outcome}
          />
          <MeasuresTable outcome={outcome} />
        </div>
      );
    case 'closed':
      return <MeasuresTable outcome={outcome} />;
  }
}
