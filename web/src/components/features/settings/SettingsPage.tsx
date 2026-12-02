import type { ReactNode } from 'react';

import { PageTitle } from '@/components/shared/PageTitle';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SETTINGS_TITLE } from '@/lib/settings';
import { useTabTitle } from '@/lib/tab-title';

type SettingsPageProps = {
  title: string;
  description?: ReactNode;
  children: ReactNode;
};

export function SettingsPage({
  title,
  description,
  children,
}: SettingsPageProps) {
  useTabTitle(title, SETTINGS_TITLE);

  return (
    <ScrollArea className="min-h-0 flex-1" contentClassName="min-h-full">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 @xl/pane:px-8 @xl/pane:py-8">
        <div className="flex flex-col gap-3">
          <PageTitle>{title}</PageTitle>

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
