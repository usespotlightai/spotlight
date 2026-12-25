import { GitPullRequest } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { teamSettingsPath } from '@/lib/settings';

type NoPullRequestsProps = {
  slug: string;
  teamId: string;
};

export function NoPullRequests({ slug, teamId }: NoPullRequestsProps) {
  return (
    <EmptyFrame>
      <EmptyState
        icon={GitPullRequest}
        title={t('insights.noPullRequests.noPullRequestsInThis')}
        action={
          <ButtonLink
            to={teamSettingsPath(slug, teamId, 'integrations')}
            variant="outline"
          >
            {t('insights.noPullRequests.connectARepository')}
          </ButtonLink>
        }
      >
        {t('insights.noPullRequests.pullRequestsBySpotlightPeople')}
      </EmptyState>
    </EmptyFrame>
  );
}
