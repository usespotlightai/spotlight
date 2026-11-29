import { type ReactNode, use } from 'react';
import { createPortal } from 'react-dom';

import { DockedContext } from '@/lib/decision-tray';
import { cn } from '@/lib/utils';

export function DecisionControls({ children }: { children: ReactNode }) {
  const docked = use(DockedContext);
  const row = (
    <div
      className={cn(
        'flex flex-wrap items-center justify-end gap-1',
        !docked?.controls && 'pt-1',
      )}
    >
      {children}
    </div>
  );

  return docked?.controls ? createPortal(row, docked.controls) : row;
}
