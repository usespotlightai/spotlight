import { TASK_PROPERTIES_HEADING } from '@/components/features/board/task/TaskLayout';
import { Button } from '@/components/ui/button';
import {
  useRetractCorrection,
  useTaskCorrections,
} from '@/hooks/api/useMaintenance';
import { t } from '@/lib/i18n';
import {
  CAUSE_UNKNOWN,
  correctedOn,
  RETRACT,
  RETRACTED,
  refusalOf,
  sourceOf,
  type TaskCorrection,
} from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';

type TaskCorrectionsProps = {
  teamId?: string;
  taskId: string;
};

// The task's corrections that count against its runs. The team can retract one made by mistake, and undo that.
export function TaskCorrections({ teamId, taskId }: TaskCorrectionsProps) {
  const { data: corrections = [] } = useTaskCorrections(teamId, taskId);
  const { mutate, isPending, isError, error } = useRetractCorrection();

  if (!nonEmpty(teamId) || corrections.length === 0) {
    return null;
  }

  const retract = (correction: TaskCorrection, retracted: boolean) =>
    mutate({ teamId, taskId, correctionId: correction.id, retracted });

  return (
    <section
      aria-labelledby="task-corrections"
      className="flex flex-col gap-1.5"
    >
      <h2 id="task-corrections" className={TASK_PROPERTIES_HEADING}>
        {t('maintenance.taskCorrections.corrections')}
      </h2>
      {isError && (
        <p role="alert" className="text-destructive text-sm">
          {refusalOf(error.message)}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-border">
        {corrections.map((correction) => (
          <li
            key={correction.id}
            data-slot="task-correction"
            className="flex flex-col gap-1 py-2 text-sm"
          >
            <span className="flex items-baseline justify-between gap-3 text-muted-foreground">
              <span>{sourceOf(correction)}</span>
              <time dateTime={correction.at}>{correctedOn(correction.at)}</time>
            </span>
            {nonEmpty(correction.text) && (
              <p
                className={`line-clamp-3 break-words ${correction.retracted ? 'text-muted-foreground line-through' : 'text-foreground'}`}
              >
                {correction.text}
              </p>
            )}
            {correction.causeUnknown && !correction.retracted && (
              <p className="text-muted-foreground">{CAUSE_UNKNOWN}</p>
            )}
            {correction.retracted ? (
              <span className="flex items-center justify-between gap-3 text-muted-foreground">
                <span>{RETRACTED}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isPending}
                  onClick={() => retract(correction, false)}
                >
                  {t('maintenance.taskCorrections.undo')}
                </Button>
              </span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                disabled={isPending}
                onClick={() => retract(correction, true)}
              >
                {RETRACT}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
