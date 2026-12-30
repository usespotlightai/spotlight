import { useParams } from 'react-router';

import { AddHostLink } from '@/components/features/runners/AddHostLink';
import { FilteredRunners } from '@/components/features/runners/FilteredRunners';
import { NoHostsYet } from '@/components/features/runners/NoHostsYet';
import { TurnOnPoolLink } from '@/components/features/runners/TurnOnPoolLink';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Notice } from '@/components/shared/Notice';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useRunners } from '@/hooks/api/useRunners';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { usePlatformPool } from '@/hooks/usePlatformPool';
import { useStoredState } from '@/hooks/useStoredState';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { isAdmin } from '@/lib/role';
import { asRunnerFilter, FALLBACK_RUNNER_FILTER } from '@/lib/runner';
import { SETTINGS_TITLE } from '@/lib/settings';
import { TrailContext, useTrail } from '@/lib/trail';

const FILTER_KEY = 'spotlight.runner-filter';

export function Runners() {
  const { slug } = useParams();
  const fleet = useRunners(slug);
  const { data: harnesses } = useHarnesses();
  const { data: workspace } = useWorkspace(slug);
  const platformPool = usePlatformPool(slug);
  const [stored, store] = useStoredState(FILTER_KEY, FALLBACK_RUNNER_FILTER);
  const { trail, forward } = useTrail([{ label: t('pages.runners.title') }]);

  if (!nonEmpty(slug)) {
    return null;
  }

  const adds = workspace ? isAdmin(workspace.role) : false;
  const hosts = fleet.data?.hosts;
  const pools = fleet.data?.pools ?? [];
  const offersPool =
    nonEmpty(platformPool?.path) && fleet.data?.platformPoolOn === false;

  return (
    <TrailContext value={forward}>
      <PageHeader
        title={<Breadcrumbs segments={trail} within={SETTINGS_TITLE} />}
        actions={
          <>
            {offersPool && (
              <TurnOnPoolLink
                name={platformPool.name}
                path={platformPool.path}
              />
            )}
            {adds && <AddHostLink slug={slug} />}
          </>
        }
      />

      {failed(fleet) ? (
        <Notice>
          <CouldNotLoad
            what={t('pages.runners.loadErrorSubject')}
            retrying={fleet.isFetching}
            onRetry={() => void fleet.refetch()}
          />
        </Notice>
      ) : hosts?.length === 0 && pools.length === 0 ? (
        <NoHostsYet
          slug={slug}
          adds={adds}
          platformPool={platformPool}
          poolOn={fleet.data?.platformPoolOn ?? false}
        />
      ) : (
        <FilteredRunners
          slug={slug}
          filter={asRunnerFilter(stored)}
          onFilter={store}
          loading={loading(fleet)}
          hosts={hosts ?? []}
          pools={pools}
          harnesses={harnesses}
          selectable={adds}
        />
      )}
    </TrailContext>
  );
}
