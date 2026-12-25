import type { ReactNode } from 'react';

import { useStaysOffline } from '@/hooks/useStaysOffline';
import { t } from '@/lib/i18n';

type LoadingStatusProps = {
  label: string;
  slot?: string;
  className?: string;
  children: ReactNode;
};

export function LoadingStatus({
  label,
  slot,
  className,
  children,
}: LoadingStatusProps) {
  if (useStaysOffline()) {
    return (
      <div role="status" data-slot={slot} className="px-4 py-6">
        <p className="text-muted-foreground text-sm">
          {t('shared.loadingStatus.notLoadedYetYouAre')}
        </p>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label={label}
      data-slot={slot}
      className={className}
    >
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
