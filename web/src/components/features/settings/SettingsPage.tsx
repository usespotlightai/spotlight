import type { ReactNode } from 'react';

import { PageTitle, PageTitleSkeleton } from '@/components/shared/PageTitle';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SETTINGS_TITLE } from '@/lib/settings';
import { useTabTitle } from '@/lib/tab-title';

type SettingsPageProps = {
  title: string | null;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
};

export function SettingsPage({
  title,
  description,
  action,
  children,
}: SettingsPageProps) {
  useTabTitle(title ?? undefined, SETTINGS_TITLE);

  return (
    <ScrollArea className="min-h-0 flex-1" contentClassName="min-h-full">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 @xl/pane:px-8 @xl/pane:py-8">
        <div className="flex flex-col gap-3">
          <div className="flex min-h-7 items-center justify-between gap-4">
            {title === null ? (
              <PageTitleSkeleton />
            ) : (
              <PageTitle>{title}</PageTitle>
            )}

            {Boolean(action) && <div className="shrink-0">{action}</div>}
          </div>

          {Boolean(description) && (
            <p className="text-muted-foreground text-sm leading-6">
              {description}
            </p>
          )}
        </div>

        {children}
      </div>
    </ScrollArea>
  );
}
