import { ConnectionRow } from '@/components/features/runs/network/ConnectionRow';
import { DetailProperty } from '@/components/features/trace/view/detail/DetailProperty';
import { DetailSection } from '@/components/features/trace/view/detail/DetailSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useRunNetwork } from '@/hooks/api/useRunNetwork';
import { notFound } from '@/lib/error';
import { failed, loading } from '@/lib/query';
import {
  connectionGroups,
  ENFORCEMENT_DESCRIPTION,
  ENFORCEMENT_LABELS,
} from '@/lib/run-network';
import { cn } from '@/lib/utils';

const ENFORCEMENT = 'Enforcement';

export function RunNetwork({
  teamId,
  runId,
}: {
  teamId: string;
  runId: string;
}) {
  const query = useRunNetwork(teamId, runId);

  if (loading(query)) {
    return (
      <DetailSection title="Egress">
        <LoadingStatus label="Loading the egress">
          <dl>
            <DetailProperty name={ENFORCEMENT}>
              <SkeletonLine className="w-20" />
            </DetailProperty>
          </dl>
        </LoadingStatus>
      </DetailSection>
    );
  }

  if (failed(query) && notFound(query.error)) {
    return null;
  }

  if (failed(query)) {
    return (
      <CouldNotLoad
        what="The egress of the run"
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
        className="items-start"
      />
    );
  }

  const network = query.data;

  if (
    !network ||
    (network.egressEnforcement === null && network.connections.length === 0)
  ) {
    return null;
  }

  const groups = connectionGroups(network);

  return (
    <>
      <DetailSection title="Egress">
        <dl data-slot="run-network">
          <DetailProperty name={ENFORCEMENT}>
            {network.egressEnforcement ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- the trigger renders this button around its children
                    <button
                      type="button"
                      className="cursor-default rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
                    />
                  }
                >
                  <span
                    data-slot="egress-enforcement"
                    className={cn(
                      network.egressEnforcement === 'not-enforced' &&
                        'text-amber-600 dark:text-amber-400',
                    )}
                  >
                    {ENFORCEMENT_LABELS[network.egressEnforcement]}
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-80">
                  {ENFORCEMENT_DESCRIPTION[network.egressEnforcement]}
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className="text-muted-foreground">Not checked</span>
            )}
          </DetailProperty>
          <DetailProperty name="Connections">
            {network.connections.length}
          </DetailProperty>
        </dl>
      </DetailSection>

      {groups.length > 0 && (
        <DetailSection title="Destinations">
          <ul aria-label="Destinations" className="flex flex-col">
            {groups.map((group) => (
              <ConnectionRow key={group.key} group={group} />
            ))}
          </ul>
        </DetailSection>
      )}
    </>
  );
}
