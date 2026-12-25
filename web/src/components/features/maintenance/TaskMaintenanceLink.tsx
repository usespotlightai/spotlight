import { Repeat } from 'lucide-react';

import { FixProofList } from '@/components/features/maintenance/FixProofList';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useTaskMaintenance } from '@/hooks/api/useMaintenance';
import { t } from '@/lib/i18n';
import { fixesOf, fixProofsOf, patternPath } from '@/lib/maintenance';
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
      <LoadingStatus
        label={t('maintenance.taskMaintenanceLink.loadingThePattern')}
        className={ROW}
      >
        <Repeat className="size-4 text-muted-foreground" aria-hidden />
        <SkeletonLine className="w-40" />
      </LoadingStatus>
    );
  }

  if (!fixes) {
    return null;
  }

  const { pattern } = fixes;
  const proofs = fixProofsOf(pattern);

  const link = (
    <TrailLink
      to={patternPath(slug, teamId, pattern.id)}
      className={`${ROW} outline-none transition-colors hover:bg-accent`}
      title={fixesOf(pattern)}
    >
      <Repeat className="size-4 text-muted-foreground" aria-hidden />
      <span className="truncate text-foreground">{pattern.summary}</span>
    </TrailLink>
  );

  return proofs.length === 0 ? (
    link
  ) : (
    <div className="flex flex-col">
      {link}
      <FixProofList proofs={proofs} className="px-2 pb-1" />
    </div>
  );
}
