import { Navigate, Outlet, useLocation } from 'react-router';

import { CantReachServer } from '@/components/shell/auth/CantReachServer';
import { useSession } from '@/hooks/api/useSession';
import { useWorkspaces } from '@/hooks/api/useWorkspaces';
import { useErrorReportsAs } from '@/hooks/useErrorReportsAs';
import { useQueryCacheOwnedBy } from '@/hooks/useQueryCacheOwner';
import { loading } from '@/lib/query';
import { waitingForServer } from '@/lib/server-outage';

const CREATE_WORKSPACE = '/workspaces/new';

export function RequireAuth() {
  const sessionQuery = useSession();
  const { data: session, isPending } = sessionQuery;
  const location = useLocation();
  const signedIn = Boolean(session?.user);
  const workspaces = useWorkspaces(signedIn);
  const userId = session?.user.id ?? null;
  const cacheOwned = useQueryCacheOwnedBy(userId);

  useErrorReportsAs(userId);

  if (waitingForServer(sessionQuery)) {
    return <CantReachServer onRetry={() => void sessionQuery.refetch()} />;
  }

  if (isPending) {
    return null;
  }

  if (!signedIn) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (waitingForServer(workspaces)) {
    return <CantReachServer onRetry={() => void workspaces.refetch()} />;
  }

  if (!cacheOwned || loading(workspaces)) {
    return null;
  }

  if (workspaces.data?.length === 0 && location.pathname !== CREATE_WORKSPACE) {
    return <Navigate to={CREATE_WORKSPACE} replace />;
  }

  return <Outlet />;
}
