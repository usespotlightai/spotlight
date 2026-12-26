import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  type StopRunningInput,
  useStopRunningReplays,
} from '@/hooks/api/useStopRunningReplays';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

type StopRunningProps = {
  target: StopRunningInput;
  // Called with the stop's note, if it has one, once the stop went through.
  onStopped?: (note: string | null) => void;
};

const WORDS = {
  search: {
    question: t('stations.stopRunning.title.search'),
    effect: t('stations.stopRunning.description.search'),
    confirm: t('stations.stopRunning.confirm.search'),
    failed: t('stations.stopRunning.error.search'),
  },
  calibration: {
    question: t('stations.stopRunning.title.calibration'),
    effect: t('stations.stopRunning.description.calibration'),
    confirm: t('stations.stopRunning.confirm.calibration'),
    failed: t('stations.stopRunning.error.calibration'),
  },
  check: {
    question: t('stations.stopRunning.title.check'),
    effect: t('stations.stopRunning.description.check'),
    confirm: t('stations.stopRunning.confirm.check'),
    failed: t('stations.stopRunning.error.check'),
  },
} as const;

// Stops a running search, calibration or replay check at the station, after asking once.
export function StopRunning({ target, onStopped }: StopRunningProps) {
  const [open, setOpen] = useState(false);
  const stopping = useStopRunningReplays();
  const words = WORDS[target.kind];

  const stop = () => {
    setOpen(false);
    stopping.mutate(target, { onSuccess: onStopped });
  };

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button variant="outline" size="sm" disabled={stopping.isPending}>
              {stopping.isPending
                ? t('stations.stopRunning.pending')
                : t('stations.stopRunning.stop')}
            </Button>
          }
        />
        <PopoverContent
          align="end"
          className="flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-3 p-3"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-medium text-foreground text-sm">
              {words.question}
            </h2>
            <p className="text-muted-foreground text-xs">{words.effect}</p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t('common.action.cancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={stop}>
              {words.confirm}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {stopping.isError && (
        <p
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          {words.failed} {messageOf(stopping.error)}
        </p>
      )}
    </div>
  );
}
