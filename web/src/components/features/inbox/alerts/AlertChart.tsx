import {
  Area,
  AreaChart,
  ReferenceDot,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { ChartTip } from '@/components/shared/chart/ChartTip';
import { ResponsiveChart } from '@/components/shared/chart/ResponsiveChart';
import { type TipPlacement, useCursorTooltip } from '@/hooks/useCursorTooltip';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  ALERT_LEVEL,
  type AlertPoint,
  BEFORE_LEVEL,
  formatFiring,
  formatMeasureValue,
  formatRule,
  type StationAlertFiring,
  thresholdLine,
} from '@/lib/station-alert';
import { alertMeasureLabel } from '@/lib/station-monitoring';

const ALERT_CHART_HEIGHT = 96;

const PADDING = 0.15;

type Reference = { label: string; value: number };

const referenceOf = (alert: StationAlertFiring): Reference | null => {
  const level = thresholdLine(alert);

  if (level !== null) {
    return { label: ALERT_LEVEL, value: level };
  }

  return alert.baseline === null
    ? null
    : { label: BEFORE_LEVEL, value: alert.baseline };
};

const domainOf = (
  alert: StationAlertFiring,
  reference: Reference | null,
): [number, number] => {
  const values = [
    ...alert.series.flatMap((point) =>
      point.value === null ? [] : [point.value],
    ),
    ...(reference === null ? [] : [reference.value]),
  ];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low || Math.abs(high) || 1) * PADDING;

  return [Math.max(0, low - pad), high + pad];
};

const TipContent = ({
  placement,
  active,
  payload,
  alert,
  reference,
}: {
  placement: TipPlacement;
  active?: boolean;
  payload?: { payload: AlertPoint }[];
  alert: StationAlertFiring;
  reference: Reference | null;
}) => {
  const point = payload?.[0]?.payload;

  if (!active || !point) {
    return null;
  }

  const shown = (value: number | null) =>
    formatMeasureValue(alert.rule.measure, value, alert.currency);

  return (
    <ChartTip
      placement={placement}
      note={{
        title: t('inbox.alertChart.runEndedEndedAt', {
          endedAt: formatDay(point.endedAt.slice(0, 10)),
        }),
        rows: [
          [alertMeasureLabel(alert.rule.measure), shown(point.value)],
          ...(reference === null
            ? []
            : ([[reference.label, shown(reference.value)]] as const)),
          ...(point.runId === alert.runId
            ? ([
                [t('inbox.alertChart.alert'), t('inbox.alertChart.firedHere')],
              ] as const)
            : []),
        ],
      }}
    />
  );
};

export function AlertChart({ alert }: { alert: StationAlertFiring }) {
  const cursor = useCursorTooltip();
  const reference = referenceOf(alert);
  const fired = alert.series.find((point) => point.runId === alert.runId);

  return (
    <figure
      data-slot="alert-chart"
      className="[&_*:focus:not(:focus-visible)]:outline-none"
    >
      <div {...cursor.area}>
        <ResponsiveChart height={ALERT_CHART_HEIGHT}>
          <AreaChart
            data={[...alert.series]}
            title={formatRule(alert)}
            desc={formatFiring(alert)}
            margin={{ top: 4, right: 4, bottom: 4, left: 4 }}
          >
            <XAxis dataKey="runId" hide />
            <YAxis hide domain={domainOf(alert, reference)} />
            <Tooltip
              {...cursor.tooltip}
              content={
                <TipContent
                  placement={cursor.placement}
                  alert={alert}
                  reference={reference}
                />
              }
              cursor={{ stroke: 'var(--chart-grid)' }}
            />
            {reference !== null && (
              <ReferenceLine
                y={reference.value}
                stroke="var(--chart-axis)"
                strokeDasharray="3 3"
              />
            )}
            <Area
              dataKey="value"
              stroke="var(--chart-primary)"
              strokeWidth={1.5}
              fill="var(--chart-primary)"
              fillOpacity={0.08}
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
            {fired !== undefined && fired.value !== null && (
              <ReferenceDot
                x={fired.runId}
                y={fired.value}
                r={3}
                fill="var(--chart-primary)"
                stroke="var(--card)"
                strokeWidth={1.5}
              />
            )}
          </AreaChart>
        </ResponsiveChart>
      </div>
    </figure>
  );
}
