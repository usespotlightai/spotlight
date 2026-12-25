import { t } from '@/lib/i18n';
import { formatCount } from '@/lib/insights';
import { dotRadius, type RunsScale } from '@/lib/insights-changes';

export function RunsSizeLegend({ scale }: { scale: RunsScale }) {
  return (
    <span
      data-slot="runs-size-legend"
      role="img"
      aria-label={t('insights.runsSizeLegend.dotSizeShowsRunsFrom', {
        min: formatCount(scale.domain[0]),
        max: formatCount(scale.domain[1]),
      })}
      className="flex items-center gap-3"
    >
      <span>{t('insights.runsSizeLegend.runs')}</span>
      {scale.legend.map((runs) => {
        const radius = dotRadius(scale, runs);
        const side = Math.ceil(radius * 2) + 2;

        return (
          <span key={runs} className="flex items-center gap-1.5">
            <svg aria-hidden width={side} height={side} className="shrink-0">
              <circle
                cx={side / 2}
                cy={side / 2}
                r={radius}
                fill="none"
                stroke="var(--chart-axis)"
                strokeWidth="1"
              />
            </svg>
            <span className="tabular-nums">{formatCount(runs)}</span>
          </span>
        );
      })}
    </span>
  );
}
