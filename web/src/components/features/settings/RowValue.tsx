import type { ReactNode } from 'react';

/** The value at the end of a row. It has a column of its own, so that descriptions end at the same place. */
export function RowValue({ children }: { children: ReactNode }) {
  return (
    <span className="flex justify-end whitespace-nowrap text-muted-foreground text-xs tabular-nums @max-md/pane:justify-start @md/pane:min-w-36">
      {children}
    </span>
  );
}
