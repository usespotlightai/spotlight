import { ErrorBoundary } from '@sentry/react';
import { QueryClientContext } from '@tanstack/react-query';
import { type ReactNode, useContext, useState } from 'react';
import { useLocation } from 'react-router';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { t } from '@/lib/i18n';
import { startOver } from '@/lib/start-over';
import { cn } from '@/lib/utils';

type PageErrorBoundaryProps = {
  what?: string;
  centered?: boolean;
  children: ReactNode;
};

export function PageErrorBoundary({
  what = t('shell.pageErrorBoundary.thisPage'),
  centered = false,
  children,
}: PageErrorBoundaryProps) {
  const { pathname } = useLocation();
  const [failedAt, setFailedAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const queryClient = useContext(QueryClientContext);

  if (failedAt !== null && failedAt !== pathname) {
    setFailedAt(null);
    setAttempt(attempt + 1);
  }

  return (
    <ErrorBoundary
      key={attempt}
      onError={() => setFailedAt(pathname)}
      onReset={() => setFailedAt(null)}
      fallback={(fallback) => (
        <CouldNotLoad
          what={what}
          retrying={false}
          onRetry={() => fallback.resetError()}
          onStartOver={() => void startOver(queryClient)}
          className={cn('py-16', centered && 'min-w-0 flex-1')}
        />
      )}
    >
      {children}
    </ErrorBoundary>
  );
}
