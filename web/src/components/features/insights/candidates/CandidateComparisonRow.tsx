import { BestValueMark } from '@/components/features/insights/BestValueMark';
import { CandidateCost } from '@/components/features/insights/candidates/CandidateCost';
import { GainTrack } from '@/components/features/insights/candidates/GainTrack';
import { ReplayStateIcon } from '@/components/features/insights/candidates/ReplayStateIcon';
import { ConfigPlan } from '@/components/features/insights/changes/ConfigPlan';
import { ClampedCell } from '@/components/shared/nested-table/ClampedCell';
import { ExpandingRow } from '@/components/shared/nested-table/ExpandingRow';
import { ExpandToggle } from '@/components/shared/nested-table/ExpandToggle';
import {
  OUTER_DIVIDER,
  OUTER_GUIDE,
  OUTER_INDENT,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { RowDetail } from '@/components/shared/nested-table/RowDetail';
import { ButtonLink } from '@/components/ui/button-link';
import { configPlan, hasTextDiff } from '@/lib/config-plan';
import { t } from '@/lib/i18n';
import { formatCount } from '@/lib/insights';
import {
  changeLinkOf,
  formatCostPerRun,
  formatSource,
  heldOutBrief,
  type SetCandidate,
} from '@/lib/insights-candidates';
import { nonEmpty } from '@/lib/non-empty';
import { formatPercent } from '@/lib/percent';
import { configChangesOf } from '@/lib/station-config';
import { cn } from '@/lib/utils';

type CandidateComparisonRowProps = {
  candidate: SetCandidate;
  heldOut: boolean;
};

export function CandidateComparisonRow({
  candidate,
  heldOut,
}: CandidateComparisonRowProps) {
  const { shown } = candidate;
  const changes = configChangesOf(candidate.changes);
  const entries = configPlan(changes);
  const wide = hasTextDiff(entries);
  const link = changeLinkOf(candidate);
  return (
    <ExpandingRow
      slot="replayed-candidate"
      className={cn(OUTER_GUIDE, OUTER_DIVIDER)}
    >
      {(expansion) => (
        <>
          <div
            className={cn(
              'col-span-full flex min-w-0 flex-col gap-0.5 @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1',
              OUTER_INDENT,
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <ExpandToggle expansion={expansion}>
                {candidate.name}
              </ExpandToggle>
              {candidate.onFrontier === true && <BestValueMark />}
              {candidate.replayState &&
                candidate.replayState !== 'finished' && (
                  <ReplayStateIcon
                    state={candidate.replayState}
                    stoppedBecause={candidate.replayStoppedBecause}
                  />
                )}
            </div>
          </div>

          <ClampedCell
            expansion={expansion}
            pinned={wide}
            preview={<ConfigPlan entries={entries} firstLine />}
          >
            {changes.length > 0 && <ConfigPlan entries={entries} />}
          </ClampedCell>

          <NestedCell
            heading={t('insights.candidateComparisonRow.source')}
            numeric={false}
          >
            <span className="whitespace-nowrap">
              {formatSource('searched')}
            </span>
          </NestedCell>

          <NestedCell
            heading={t('insights.candidateComparisonRow.candidate')}
            strong
          >
            {formatPercent(shown.successRate)}
          </NestedCell>
          <NestedCell heading={t('insights.candidateComparisonRow.live')}>
            {formatPercent(shown.liveSuccessRate)}
          </NestedCell>
          <div className="col-span-full grid h-5 min-w-0 items-center self-start pl-(--cell-indent,0.5rem) @4xl:col-span-1 @4xl:pl-0 @lg:group-data-compact/nested:col-span-1 @lg:group-data-compact/nested:pl-0">
            <GainTrack gain={candidate.gainOverLive} />
          </div>
          <NestedCell
            heading={t('insights.candidateComparisonRow.costPerRun')}
            strong
          >
            <CandidateCost candidate={candidate} />
          </NestedCell>
          <NestedCell heading={t('insights.candidateComparisonRow.liveCost')}>
            {shown.liveCostPerRun === null
              ? '–'
              : formatCostPerRun(shown.liveCostPerRun, candidate.currency)}
          </NestedCell>
          {heldOut && (
            <NestedCell heading={t('insights.candidateComparisonRow.heldOut')}>
              {heldOutBrief(candidate)}
            </NestedCell>
          )}
          <NestedCell heading={t('insights.candidateComparisonRow.runs')}>
            {formatCount(shown.runs)}
          </NestedCell>

          {nonEmpty(link) ? (
            <ButtonLink
              variant="outline"
              size="sm"
              href={link}
              className="-my-0.5 justify-self-start whitespace-nowrap @4xl:justify-self-end @lg:group-data-compact/nested:justify-self-end"
            >
              {t('insights.candidateComparisonRow.pullRequest')}
            </ButtonLink>
          ) : (
            <span className="hidden @4xl:block @lg:group-data-compact/nested:block" />
          )}

          {wide && (
            <RowDetail expansion={expansion} className="col-[2/-1]">
              <ConfigPlan entries={entries} />
            </RowDetail>
          )}
        </>
      )}
    </ExpandingRow>
  );
}
