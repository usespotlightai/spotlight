import { CandidateUsage } from '@/components/features/insights/candidates/CandidateUsage';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  costBasisNote,
  formatCostPerRun,
  type SetCandidate,
} from '@/lib/insights-candidates';
import { pricedRunsNote, usageRows, usageTitle } from '@/lib/run-usage';

type CandidateCostProps = {
  candidate: SetCandidate;
};

export function CandidateCost({ candidate }: CandidateCostProps) {
  const cost = formatCostPerRun(candidate.shown.costPerRun, candidate.currency);
  const note = costBasisNote(candidate);
  const usage = candidate.usageOnCompared;

  if (usage === null && note === null) {
    return cost;
  }

  return (
    <Tooltip>
      <TooltipTrigger
        // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- the trigger renders this button around its children
        render={<button type="button" className="outline-none" />}
      >
        {cost}
      </TooltipTrigger>
      <TooltipContent className="text-xs">
        {usage === null ? (
          note
        ) : (
          <CandidateUsage
            title={usageTitle(usage)}
            notes={[
              note,
              pricedRunsNote(usage, candidate.live?.usage ?? null),
            ].filter((each): each is string => each !== null)}
            rows={usageRows(
              usage,
              candidate.live?.usage ?? null,
              candidate.usageChangeOverLive,
            )}
          />
        )}
      </TooltipContent>
    </Tooltip>
  );
}
