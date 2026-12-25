import { useState } from 'react';

import { ProposeCeilingRaise } from '@/components/features/stations/activity/ProposeCeilingRaise';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  useCalibrationPlan,
  useStartCalibration,
} from '@/hooks/api/useCalibration';
import type { CalibrationPlanResponseDto } from '@/lib/api';
import { calibrationPlanText } from '@/lib/calibration-plan';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

const planNote = (
  error: unknown,
  plan: CalibrationPlanResponseDto | undefined,
): string => {
  if (error !== null) {
    return messageOf(error, t('stations.startCalibration.couldNotReadThePlan'));
  }

  return plan === undefined
    ? t('stations.startCalibration.readingThePlan')
    : calibrationPlanText(plan);
};

type StartCalibrationProps = {
  teamId: string;
  stationId: string;
  // What the button says, when it retries a calibration that stopped at its ceiling.
  label?: string;
};

// Starts a calibration of the station after showing its plan and cost, or why it can't start.
export function StartCalibration({
  teamId,
  stationId,
  label = t('stations.startCalibration.calibrate'),
}: StartCalibrationProps) {
  const [open, setOpen] = useState(false);
  const plan = useCalibrationPlan(teamId, stationId, open);
  const starting = useStartCalibration();
  // Only a plan read for this opening, and read whole, may start one.
  const shown = plan.isFetching || plan.isError ? undefined : plan.data;
  const refusal = shown?.refusal ?? null;
  const raise = shown?.raise ?? null;
  const said = raise !== null && shown?.needed ? null : refusal;

  const start = () => {
    setOpen(false);
    starting.mutate({ teamId, stationId });
  };

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button variant="outline" disabled={starting.isPending}>
              {starting.isPending
                ? t('stations.startCalibration.starting')
                : label}
            </Button>
          }
        />
        <PopoverContent
          align="end"
          className="flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3 p-3"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-medium text-foreground text-sm">
              {t('stations.startCalibration.calibrateTheStation')}
            </h2>
            <p className="text-muted-foreground text-xs">
              {planNote(plan.isError ? plan.error : null, shown)}
            </p>
            {nonEmpty(shown?.judge.judgedBy) && (
              <p
                data-slot="judged-by"
                className="text-muted-foreground text-xs"
              >
                {shown.judge.judgedBy}
              </p>
            )}
            {said !== null && (
              <p className="text-amber-700 text-xs dark:text-amber-400">
                {said}
              </p>
            )}
            {raise !== null && (
              <ProposeCeilingRaise
                teamId={teamId}
                stationId={stationId}
                raise={raise}
              />
            )}
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t('stations.startCalibration.cancel')}
            </Button>
            <Button
              size="sm"
              onClick={start}
              disabled={shown === undefined || refusal !== null}
            >
              {t('stations.startCalibration.calibrate')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {starting.isError && (
        <p
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          {messageOf(
            starting.error,
            t('stations.startCalibration.couldNotStartTheCalibration'),
          )}
        </p>
      )}
    </div>
  );
}
