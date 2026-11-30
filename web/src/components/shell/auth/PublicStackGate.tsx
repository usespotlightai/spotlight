import { Outlet, useMatch } from 'react-router';

import { CantReachServer } from '@/components/shell/auth/CantReachServer';
import { useSession } from '@/hooks/api/useSession';
import { useWorkspaces } from '@/hooks/api/useWorkspaces';
import { RUN_CHANGES_URL, TASK_CHANGES_URL } from '@/lib/change-stack-routes';
import { lazyPage } from '@/lib/lazy-page';
import { loading } from '@/lib/query';
import { sessionUnreachable } from '@/lib/session-outage';

const PublicChangeStack = lazyPage(
  () => import('@/routes/PublicChangeStack'),
  (module) => module.PublicChangeStack,
);

export function PublicStackGate() {
  const task = useMatch(TASK_CHANGES_URL);
  const run = useMatch(RUN_CHANGES_URL);
  const slug = (task ?? run)?.params.slug;
  const sessionQuery = useSession();
  const { data: session, isPending } = sessionQuery;
  const signedIn = Boolean(session?.user);
  const workspaces = useWorkspaces(signedIn && slug !== undefined);

  if (slug === undefined) {
    return <Outlet />;
  }

  if (sessionUnreachable(sessionQuery)) {
    return <CantReachServer onRetry={() => void sessionQuery.refetch()} />;
  }

  if (isPending) {
    return null;
  }

  if (!signedIn) {
    return <PublicChangeStack />;
  }

  if (loading(workspaces)) {
    return null;
  }

  const member =
    workspaces.data?.some((workspace) => workspace.slug === slug) ?? true;

  return member ? <Outlet /> : <PublicChangeStack />;
}
