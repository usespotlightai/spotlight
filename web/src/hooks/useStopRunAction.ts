import { Square } from 'lucide-react';

import { useStopInFlight, useStopRun } from '@/hooks/api/useStopRun';
import type { MenuAction } from '@/lib/context-menu';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

export function useStopRunAction(
  teamId: string | undefined,
  runId: string,
  stoppable: boolean,
): MenuAction | null {
  const stop = useStopRun();
  const stopping = useStopInFlight(runId);

  return nonEmpty(teamId) && stoppable
    ? {
        label: t('common.useStopRunAction.stopRun'),
        icon: Square,
        disabled: stopping,
        onSelect: () => stop.mutate({ teamId, runId }),
      }
    : null;
}
