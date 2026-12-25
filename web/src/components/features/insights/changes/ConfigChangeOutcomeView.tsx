import type { ReactNode } from 'react';

import { OutcomeVerdict } from '@/components/features/insights/changes/OutcomeVerdict';
import { ComparisonTable } from '@/components/features/insights/ComparisonTable';
import { Translated } from '@/components/shared/Translated';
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
import { t } from '@/lib/i18n';

type ConfigChangeOutcomeViewProps = {
  outcome: ConfigChangeOutcome | null;
};

const LINE = 'text-muted-foreground text-xs leading-5';

const COUNTED = 'text-foreground tabular-nums';

function SupersededRuns({ children }: { children?: ReactNode }) {
  return (
    <WithTooltip tooltip={SUPERSEDED_NOTE}>
      <span className={COUNTED}>{children}</span>
    </WithTooltip>
  );
}

export function ConfigChangeOutcomeView({
  outcome,
}: ConfigChangeOutcomeViewProps) {
  if (outcome === null) {
    return (
      <p className="text-muted-foreground text-xs leading-5">
        {t('insights.configChangeOutcomeView.noOutcomeOnRecordFor')}
      </p>
    );
  }

  switch (outcome.window) {
    case 'collecting':
      return (
        <p className={LINE}>
          <Translated
            message="insights.configChangeOutcomeView.collectedRuns"
            parts={{ runs: <span className={COUNTED} /> }}
            values={{ runs: windowLabel(outcome) }}
          />
        </p>
      );
    case 'superseded':
      return (
        <p className={LINE}>
          <Translated
            message="insights.configChangeOutcomeView.noVerdictANewerChange"
            parts={{ runs: <SupersededRuns /> }}
            values={{ runs: windowLabel(outcome) }}
          />
        </p>
      );
    case 'closed':
      return <ClosedOutcome outcome={outcome} />;
  }
}

function ClosedOutcome({ outcome }: { outcome: ConfigChangeOutcome }) {
  return (
    <div className="flex flex-col gap-1">
      <ComparisonTable
        label={t('insights.configChangeOutcomeView.outcomeOfTheChange')}
        slot="config-change-outcome"
        oneLabel={t('insights.configChangeOutcomeView.before')}
        otherLabel={t('insights.configChangeOutcomeView.after')}
        lastLabel={t('insights.configChangeOutcomeView.verdict')}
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
