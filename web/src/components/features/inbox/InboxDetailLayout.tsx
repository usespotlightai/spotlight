import type { ReactNode } from 'react';

import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { ScrollArea } from '@/components/ui/scroll-area';

type InboxDetailLayoutProps = {
  trail: readonly BreadcrumbSegment[];
  /** False where the page has an H1 of its own. */
  heading?: boolean;
  children: ReactNode;
};

export function InboxDetailLayout({
  trail,
  heading = true,
  children,
}: InboxDetailLayoutProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={<Breadcrumbs segments={trail} />} heading={heading} />

      <ScrollArea className="min-h-0 flex-1" contentClassName="min-h-full">
        <div className="mx-auto flex w-full max-w-3xl flex-col px-6 py-6 @xl/pane:px-8 @xl/pane:py-8">
          {children}
        </div>
      </ScrollArea>
    </div>
  );
}
