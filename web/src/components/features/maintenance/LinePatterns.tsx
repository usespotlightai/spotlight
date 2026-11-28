import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { MAINTENANCE_TILES } from '@/components/features/maintenance/maintenance-tiles';
import { MaintenanceTiles } from '@/components/features/maintenance/MaintenanceTiles';
import { PatternCard } from '@/components/features/maintenance/PatternCard';
import { PatternCardSkeleton } from '@/components/features/maintenance/PatternCardSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import {
  useDecidePattern,
  useLineMaintenance,
} from '@/hooks/api/useMaintenance';
import { listedPatterns } from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

type LinePatternsProps = {
  slug: string;
  teamId: string;
  lineId: string;
  name: string;
};

export function LinePatterns({
  slug,
  teamId,
  lineId,
  name,
}: LinePatternsProps) {
  const found = useLineMaintenance(teamId, lineId);
  const decide = useDecidePattern();
  const line = found.data;

  if (loading(found)) {
    return (
      <InsightsSection title={name}>
        <div
          role="status"
          aria-label={`Loading the patterns on ${name}`}
          className="flex flex-col gap-3"
        >
          <InsightsTilesSkeleton
            label="Maintenance measures"
            tiles={MAINTENANCE_TILES}
          />
          <PatternCardSkeleton title="w-72" />
        </div>
      </InsightsSection>
    );
  }

  if (failed(found) || !line) {
    return (
      <InsightsSection title={name}>
        <CouldNotLoad
          what={`The patterns on ${name}`}
          retrying={found.isFetching}
          onRetry={() => void found.refetch()}
        />
      </InsightsSection>
    );
  }

  const patterns = listedPatterns(line);

  return (
    <InsightsSection
      title={name}
      aside={line.enabled ? undefined : 'Maintenance is off on this line'}
    >
      {line.needsStation && (
        <p className="text-muted-foreground text-sm">
          Maintenance needs a station on a line with several work stations.
          <br />
          Line setting required: maintenance.station
        </p>
      )}

      <MaintenanceTiles line={line} />

      <div className="flex flex-col gap-3">
        {patterns.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No mistake has been corrected 3 times on 2 tasks in 14 days.
          </p>
        ) : (
          patterns.map((pattern) => (
            <PatternCard
              key={pattern.id}
              slug={slug}
              teamId={teamId}
              pattern={pattern}
              full={line.open >= line.maxOpen}
              pending={
                decide.isPending && decide.variables.patternId === pattern.id
              }
              onDecide={(decision) =>
                decide.mutate({
                  slug,
                  teamId,
                  patternId: pattern.id,
                  decision,
                })
              }
            />
          ))
        )}
      </div>
    </InsightsSection>
  );
}
