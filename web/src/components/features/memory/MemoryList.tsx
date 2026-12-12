import type { ReactNode } from 'react';

import { MemoryHead } from '@/components/features/memory/MemoryHead';
import type { MemoryDetailHeading } from '@/lib/memory';

type MemoryListProps = {
  label: string;
  columns: string;
  details: readonly MemoryDetailHeading[];
  children: ReactNode;
};

export function MemoryList({
  label,
  columns,
  details,
  children,
}: MemoryListProps) {
  return (
    <>
      <MemoryHead columns={columns} details={details} />

      <ul aria-label={label} className="flex flex-col">
        {children}
      </ul>
    </>
  );
}
