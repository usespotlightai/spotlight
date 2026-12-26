import { InfoTooltip } from '@/components/shared/InfoTooltip';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { OutcomeIcon } from '@/components/shared/OutcomeIcon';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';
import {
  formatChecks,
  formatHumanAction,
  formatPullRequestState,
  formatRunDuration,
  outcomeTone,
  runSpent,
  type StationRunOutcome,
  resolutionLabel,
  RUN_ON_TASK,
  TASK_PULL_REQUESTS,
} from '@/lib/station-insights';
import { cn } from '@/lib/utils';

type OutcomeRowProps = {
  run: StationRunOutcome;
  to: string;
};

export function OutcomeRow({ run, to }: OutcomeRowProps) {
  return (
    <li className={cn(TABLE_ROW, ROW_DIVIDER)}>
      <span className={cn(LEAD_CELL, EDGE_INDENT)}>
        <OutcomeIcon tone={outcomeTone(run)} />
        <TrailLink
          to={to}
          className="shrink-0 text-foreground outline-none after:absolute after:inset-0"
        >
          {resolutionLabel(run)}
        </TrailLink>

        {nonEmpty(run.failure) && (
          <span className="relative hidden @4xl:flex @lg:group-data-compact/nested:flex">
            <InfoTooltip tooltip={run.failure} />
          </span>
        )}
      </span>

      {nonEmpty(run.failure) && (
        <p className="col-span-full pl-(--cell-indent,0.5rem) text-muted-foreground text-xs @4xl:hidden @lg:group-data-compact/nested:hidden">
          {run.failure}
        </p>
      )}

      <NestedCell heading={RUN_ON_TASK} numeric={false}>
        {run.runNumber}
      </NestedCell>
      <NestedCell heading={t('stations.outcomeRow.checks')} numeric={false}>
        {formatChecks(run.checks)}
      </NestedCell>
      <NestedCell
        heading={t('stations.outcomeRow.humanAction')}
        numeric={false}
      >
        {formatHumanAction(run.humanAction)}
      </NestedCell>
      <NestedCell heading={TASK_PULL_REQUESTS} numeric={false}>
        {formatPullRequestState(run.pullRequestState)}
      </NestedCell>
      <NestedCell heading={t('stations.outcomeRow.duration')}>
        {formatRunDuration(run.usage)}
      </NestedCell>
      <NestedCell heading={t('stations.outcomeRow.cost')} strong>
        {runSpent(run.usage)}
      </NestedCell>
      <NestedCell heading={t('stations.outcomeRow.ended')}>
        {since(run.endedAt)}
      </NestedCell>
    </li>
  );
}
