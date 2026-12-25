import { Navigate, useParams } from 'react-router';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useLines } from '@/hooks/api/useLines';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import {
  FALLBACK_TEAM_SECTION_ID,
  linePath,
  teamSectionPath,
} from '@/lib/team';

export function TeamIndex() {
  const { slug, teamId } = useParams();
  const lines = useLines(teamId);

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  if (failed(lines)) {
    return (
      <PageNotice>
        <CouldNotLoad
          what={t('pages.teamIndex.loadErrorSubject')}
          retrying={lines.isFetching}
          onRetry={() => void lines.refetch()}
        />
      </PageNotice>
    );
  }

  if (loading(lines)) {
    return (
      <LoadingStatus
        label={t('pages.teamIndex.loading')}
        className="flex min-h-0 flex-1 flex-col"
      >
        <PageHeader />
      </LoadingStatus>
    );
  }

  const first = lines.data?.at(0);

  return (
    <Navigate
      replace
      to={
        first
          ? linePath(slug, teamId, first.id)
          : teamSectionPath(slug, teamId, FALLBACK_TEAM_SECTION_ID)
      }
    />
  );
}
