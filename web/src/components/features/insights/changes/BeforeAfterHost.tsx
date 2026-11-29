import { type ReactNode, useCallback, useMemo, useState } from 'react';

import { BeforeAfterPanel } from '@/components/features/insights/changes/BeforeAfterPanel';
import { PaneScroller } from '@/components/shared/PaneScroller';
import { useDelayedValue } from '@/hooks/useDelayedValue';
import { useSidePanelDismiss } from '@/hooks/useSidePanelDismiss';
import {
  BeforeAfterActionsContext,
  BeforeAfterShownContext,
  PANEL_SLOT,
} from '@/lib/before-after-panel';
import type { InsightsPeriod, StationNames } from '@/lib/insights';
import type { ChangeAt } from '@/lib/insights-changes';

const LEAVING = 240;

type BeforeAfterHostProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
  children: ReactNode;
};

export function BeforeAfterHost({
  slug,
  teamId,
  period,
  names,
  children,
}: BeforeAfterHostProps) {
  const [shown, setShown] = useState<ChangeAt | null>(null);
  const displayed = useDelayedValue(shown, LEAVING);
  const hide = useCallback(() => setShown(null), []);
  const { remember, close } = useSidePanelDismiss(
    PANEL_SLOT,
    shown !== null,
    hide,
  );

  const actions = useMemo(
    () => ({
      show: (change: ChangeAt) => {
        remember();
        setShown(change);
      },
      close,
    }),
    [remember, close],
  );

  return (
    <BeforeAfterActionsContext value={actions}>
      <BeforeAfterShownContext value={shown}>
        <PaneScroller
          sidePanel={
            displayed && (
              <BeforeAfterPanel
                slug={slug}
                teamId={teamId}
                period={period}
                change={displayed}
                names={names}
                open={shown !== null}
                onClose={actions.close}
              />
            )
          }
        >
          {children}
        </PaneScroller>
      </BeforeAfterShownContext>
    </BeforeAfterActionsContext>
  );
}
