import { Navigate, useSearchParams } from 'react-router';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { useWorkspaces } from '@/hooks/api/useWorkspaces';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { slackReturnPath } from '@/lib/slack-return';
import { workspacePath } from '@/lib/workspace';

export function DefaultWorkspace() {
  const workspaces = useWorkspaces();
  const [params] = useSearchParams();
  const slack = params.get('slack');
  const back = nonEmpty(slack) ? slackReturnPath(slack) : null;

  if (back !== null) {
    return <Navigate to={back} replace />;
  }

  if (failed(workspaces)) {
    return (
      <main className="flex min-h-svh items-center justify-center px-4">
        <CouldNotLoad
          what={t('pages.defaultWorkspace.loadErrorSubject')}
          retrying={workspaces.isFetching}
          onRetry={() => void workspaces.refetch()}
        />
      </main>
    );
  }

  if (loading(workspaces)) {
    return null;
  }

  const first = workspaces.data?.at(0);

  return first ? (
    <Navigate to={workspacePath(first.slug)} replace />
  ) : (
    <Navigate to="/workspaces/new" replace />
  );
}
