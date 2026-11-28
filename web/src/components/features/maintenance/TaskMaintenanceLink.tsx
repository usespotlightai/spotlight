import { Repeat } from 'lucide-react';

import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useTaskMaintenance } from '@/hooks/api/useMaintenance';
import { correctionPatternPath, seenOf } from '@/lib/maintenance';
import { loading } from '@/lib/query';

type TaskMaintenanceLinkProps = {
  slug: string;
  teamId: string;
  taskId: string;
};

const ROW =
  'flex h-7 pointer-coarse:h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm';

export function TaskMaintenanceLink({
  slug,
  teamId,
  taskId,
}: TaskMaintenanceLinkProps) {
  const found = useTaskMaintenance(teamId, taskId);
  const fixes = found.data?.fixes;

  if (loading(found)) {
    return (
      <div role="status" aria-label="Loading the pattern" className={ROW}>
        <Repeat className="size-4 text-muted-foreground" aria-hidden />
        <SkeletonLine className="w-40" />
      </div>
    );
  }

  if (!fixes) {
    return null;
  }

  const { pattern } = fixes;

  return (
    <TrailLink
      to={correctionPatternPath(slug, teamId, pattern.lineId, pattern.id)}
      className={`${ROW} outline-none transition-colors hover:bg-accent`}
      title={`Fixes a mistake people corrected: ${seenOf(pattern)}`}
    >
      <Repeat className="size-4 text-muted-foreground" aria-hidden />
      <span className="truncate text-foreground">{pattern.summary}</span>
    </TrailLink>
  );
}
