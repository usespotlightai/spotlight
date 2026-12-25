import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { idleNoteOf, type TeamRun } from '@/lib/run';
import { taskPath } from '@/lib/task';

type RunEmptyProps = {
  slug: string;
  teamId: string;
  run: TeamRun;
};

export function RunEmpty({ slug, teamId, run }: RunEmptyProps) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <p className="text-muted-foreground text-sm">{idleNoteOf(run)}</p>

      {nonEmpty(run.taskId) && (
        <ButtonLink to={taskPath(slug, teamId, run.taskId)} variant="outline">
          {t('runs.runEmpty.openTheTask')}
        </ButtonLink>
      )}
    </div>
  );
}
