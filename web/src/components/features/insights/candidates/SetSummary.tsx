import { InfoTooltip } from '@/components/shared/InfoTooltip';
import { WarningTooltip } from '@/components/shared/WarningTooltip';
import { t } from '@/lib/i18n';
import { type CandidatesSet, replayedTasksOf } from '@/lib/insights-candidates';
import { type HealthReading, healthReadingsOf } from '@/lib/replay-words';
import type { TooltipNote } from '@/lib/tooltip-note';

type SetSummaryProps = {
  set: CandidatesSet;
};

const NOT_RUN = new Set(['unknown', 'pending']);

const reading = (each: HealthReading): string => `${each.label}: ${each.text}`;

const warningNote = (warnings: readonly HealthReading[]): TooltipNote => {
  const only = warnings.at(0);

  return warnings.length === 1 && only !== undefined
    ? { title: only.label, body: only.advice, rows: only.rows }
    : {
        title: t('insights.setSummary.replaySetWarnings'),
        rows: warnings.map((each) => [each.label, each.advice]),
      };
};

export function SetSummary({ set }: SetSummaryProps) {
  const readings = healthReadingsOf(set.health, set.health.minGain);
  const warnings = readings.filter((each) => each.tone === 'bad');
  const first = warnings.at(0);
  const health: TooltipNote = {
    title: t('insights.setSummary.replaySetHealth'),
    rows: readings.map((each) => [
      each.label,
      NOT_RUN.has(each.tone) ? t('insights.setSummary.notRunYet') : each.text,
    ]),
  };

  return (
    <div
      data-slot="replay-set-health"
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground"
    >
      <span className="flex items-center gap-1">
        {replayedTasksOf(set.health.tasks, set.health.runs)}
        <InfoTooltip tooltip={health} />
      </span>

      {first !== undefined && (
        <span data-slot="set-warning" className="flex items-center gap-1.5">
          <WarningTooltip
            tone="warning"
            label={t('insights.setSummary.replaySetWarnings')}
            tooltip={warningNote(warnings)}
          />
          {warnings.length > 1
            ? t('insights.setSummary.warningAndMore', {
                warning: reading(first),
                count: warnings.length - 1,
              })
            : reading(first)}
        </span>
      )}

      {set.stationGone && <span>{t('insights.setSummary.stationGone')}</span>}

      {!set.baseline && (
        <span>{t('insights.setSummary.theLiveConfigHasntBeen')}</span>
      )}
    </div>
  );
}
