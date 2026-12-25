import { Navigate, useParams } from 'react-router';

import { AddHostSteps } from '@/components/features/runners/AddHostSteps';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { isAdmin } from '@/lib/role';
import { runnersPath } from '@/lib/runner';
import { useTrail } from '@/lib/trail';

export function AddHost() {
  const { slug } = useParams();
  const { data: workspace } = useWorkspace(slug);
  const base: BreadcrumbSegment[] = [
    ...(nonEmpty(slug)
      ? [{ label: t('pages.addHost.runners'), to: runnersPath(slug) }]
      : []),
    { label: t('pages.addHost.addAHost') },
  ];
  const { trail } = useTrail(base);

  if (!nonEmpty(slug)) {
    return null;
  }

  if (workspace && !isAdmin(workspace.role)) {
    return <Navigate to={runnersPath(slug)} replace />;
  }

  return (
    <>
      <PageHeader title={<Breadcrumbs segments={trail} />} />

      <SettingsPage
        title={t('pages.addHost.addAHost')}
        description={t('pages.addHost.hostAMachineThatRuns')}
      >
        {workspace && <AddHostSteps slug={slug} workspaceId={workspace.id} />}
      </SettingsPage>
    </>
  );
}
