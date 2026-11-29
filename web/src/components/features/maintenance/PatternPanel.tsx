import { Repeat } from 'lucide-react';

import { PatternReview } from '@/components/features/maintenance/PatternReview';
import { type PaneConfig, SidePane } from '@/components/shared/SidePane';
import { SidePaneHeader } from '@/components/shared/SidePaneHeader';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PATTERN_PANEL_SLOT } from '@/lib/maintenance';

const PATTERN_PANE: PaneConfig = {
  storageKey: 'spotlight.pattern-width',
  min: 320,
  max: 720,
  initial: 480,
  label: 'Resize the pattern',
};

type PatternPanelProps = {
  slug: string;
  teamId: string;
  patternId: string;
  open: boolean;
  onClose: () => void;
};

export function PatternPanel({
  slug,
  teamId,
  patternId,
  open,
  onClose,
}: PatternPanelProps) {
  return (
    <SidePane pane={PATTERN_PANE} open={open}>
      <div
        role="region"
        aria-label="Pattern"
        data-slot={PATTERN_PANEL_SLOT}
        className="flex min-h-0 flex-1 flex-col"
      >
        <SidePaneHeader
          icon={Repeat}
          title="Pattern"
          closeLabel="Close the pattern"
          onClose={onClose}
        />

        <ScrollArea
          className="min-h-0 flex-1"
          contentClassName="min-h-full px-4 py-4"
        >
          <PatternReview
            slug={slug}
            teamId={teamId}
            patternId={patternId}
            titled
          />
        </ScrollArea>
      </div>
    </SidePane>
  );
}
