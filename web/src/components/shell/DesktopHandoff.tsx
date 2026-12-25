import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { useDesktopHandoff } from '@/hooks/useDesktopHandoff';
import { openInDesktop } from '@/lib/desktop';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

export function DesktopHandoff({ children }: { children: ReactNode }) {
  const { link, stayHere } = useDesktopHandoff();

  if (!nonEmpty(link)) {
    return children;
  }

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 bg-background px-4 text-center">
      <div className="flex flex-col gap-1">
        <h1 className="font-medium text-foreground text-sm">
          {t('shell.desktopHandoff.openedInTheSpotlightDesktop')}
        </h1>
        <p className="text-muted-foreground text-sm">
          {t('shell.desktopHandoff.ifTheAppDidNot')}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => openInDesktop(link)}>
          {t('shell.desktopHandoff.openTheAppAgain')}
        </Button>
        <Button onClick={stayHere}>
          {t('shell.desktopHandoff.openHereInstead')}
        </Button>
      </div>
    </main>
  );
}
