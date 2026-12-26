import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { runPath, type TeamRun } from '@/lib/run';
import { taskPath } from '@/lib/task';
import { teamCrumb } from '@/lib/team-crumb';

export function useChangeStackTrail(
  slug: string | undefined,
  teamId: string | undefined,
  run: TeamRun | undefined,
): BreadcrumbSegment[] {
  const { data: workspace } = useWorkspace(slug);
  const team = workspace?.teams.find((candidate) => candidate.id === teamId);

  return [
    ...(team && nonEmpty(slug) ? [teamCrumb(slug, team)] : []),
    ...(run && nonEmpty(slug) && nonEmpty(teamId)
      ? [
          {
            label: run.taskTitle ?? t('common.useChangeStackTrail.run'),
            to: nonEmpty(run.taskId)
              ? taskPath(slug, teamId, run.taskId)
              : undefined,
          },
          {
            label: run.station?.name ?? t('common.useChangeStackTrail.run'),
            to: runPath(slug, teamId, run.id),
          },
        ]
      : []),
    { label: t('common.useChangeStackTrail.changeStack') },
  ];
}
