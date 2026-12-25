import { useState } from 'react';

import { StartOverDialog } from '@/components/features/runs/StartOverDialog';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { configurationChangedNote, type Task } from '@/lib/task';

type ConfigurationChangedNoticeProps = {
  teamId: string;
  task: Pick<Task, 'id' | 'startsOver' | 'configurationChanged'>;
  station: string;
};

export function ConfigurationChangedNotice({
  teamId,
  task,
  station,
}: ConfigurationChangedNoticeProps) {
  const [confirming, setConfirming] = useState(false);
  const note = task.startsOver
    ? configurationChangedNote(task.configurationChanged)
    : null;

  if (note === null) {
    return null;
  }

  return (
    <div
      role="status"
      aria-label={t(
        'runs.configurationChangedNotice.theLinesConfigurationChanged',
      )}
      data-slot="configuration-changed"
      className="flex items-center justify-between gap-3 px-3 pb-2"
    >
      <p className="text-muted-foreground text-xs">{note}</p>

      <Button
        type="button"
        variant="outline"
        className="shrink-0"
        onClick={() => setConfirming(true)}
      >
        {t('runs.configurationChangedNotice.startOver')}
      </Button>

      <StartOverDialog
        teamId={teamId}
        taskId={task.id}
        station={station}
        open={confirming}
        onOpenChange={setConfirming}
      />
    </div>
  );
}
