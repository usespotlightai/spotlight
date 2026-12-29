import { ChevronRight } from 'lucide-react';
import { type ReactNode, use } from 'react';

import { DecisionStatusIcon } from '@/components/shared/DecisionStatusIcon';
import { WAITING_FOR_YOU } from '@/lib/approval-status';
import { DecisionTrayContext, dockedIn } from '@/lib/decision-tray';

type DockableProps = {
  id: string;
  children: ReactNode;
};

export function Dockable({ id, children }: DockableProps) {
  const tray = use(DecisionTrayContext);
  const docked = dockedIn(tray, id);

  if (!tray || !docked) {
    return children;
  }

  const shown = tray.open && tray.shown?.id === id;

  return (
    <button
      type="button"
      data-decision
      data-slot="docked-link"
      aria-expanded={shown}
      className="group/docked flex min-h-10 w-full min-w-0 items-center gap-2 rounded-xl border-[0.5px] border-border bg-card px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => (shown ? tray.collapse() : tray.show(id))}
    >
      <DecisionStatusIcon status="pending" />
      <span className="shrink-0 font-medium text-foreground">
        {docked.waitsFor ?? WAITING_FOR_YOU}
      </span>{' '}
      <span className="min-w-0 truncate text-muted-foreground">
        {docked.label}
      </span>
      <ChevronRight
        aria-hidden
        className="ml-auto size-4 shrink-0 text-muted-foreground transition-[color,rotate] duration-200 group-hover/docked:text-foreground group-aria-expanded/docked:rotate-90 motion-reduce:transition-none"
      />
    </button>
  );
}
