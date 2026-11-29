import { type ReactNode, useCallback } from 'react';
import { useNavigate } from 'react-router';

import { PatternPanel } from '@/components/features/maintenance/PatternPanel';
import { PaneScroller } from '@/components/shared/PaneScroller';
import { useDelayedValue } from '@/hooks/useDelayedValue';
import { useSelectedPattern } from '@/hooks/useSelectedPattern';
import { useSelectedPanelDismiss } from '@/hooks/useSidePanelDismiss';
import { PATTERN_PANEL_SLOT } from '@/lib/maintenance';

const LEAVING = 240;

type PatternPanelHostProps = {
  slug: string;
  teamId: string;
  children: ReactNode;
};

export function PatternPanelHost({
  slug,
  teamId,
  children,
}: PatternPanelHostProps) {
  const navigate = useNavigate();
  const { selected, closedPath } = useSelectedPattern(slug, teamId);
  const displayed = useDelayedValue(selected, LEAVING);
  const hide = useCallback(
    () => void navigate(closedPath),
    [navigate, closedPath],
  );
  const close = useSelectedPanelDismiss(PATTERN_PANEL_SLOT, selected, hide);

  return (
    <PaneScroller
      sidePanel={
        displayed !== null && (
          <PatternPanel
            slug={slug}
            teamId={teamId}
            patternId={displayed}
            open={selected !== null}
            onClose={close}
          />
        )
      }
    >
      {children}
    </PaneScroller>
  );
}
