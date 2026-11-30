import { Navigate, Outlet, useLocation } from 'react-router';

import { CantReachServer } from '@/components/shell/auth/CantReachServer';
import { useSession } from '@/hooks/api/useSession';
import { sessionUnreachable } from '@/lib/session-outage';

const cameFrom = (state: unknown): string | undefined => {
  if (typeof state !== 'object' || state === null || !('from' in state)) {
    return undefined;
  }

  const { from } = state;
  if (typeof from !== 'object' || from === null || !('pathname' in from)) {
    return undefined;
  }

  return typeof from.pathname === 'string' ? from.pathname : undefined;
};

export function RequireGuest() {
  const sessionQuery = useSession();
  const { data: session, isPending } = sessionQuery;
  const location = useLocation();

  if (sessionUnreachable(sessionQuery)) {
    return <CantReachServer onRetry={() => void sessionQuery.refetch()} />;
  }

  if (isPending) {
    return null;
  }

  if (session?.user) {
    return <Navigate to={cameFrom(location.state) ?? '/'} replace />;
  }

  return <Outlet />;
}
