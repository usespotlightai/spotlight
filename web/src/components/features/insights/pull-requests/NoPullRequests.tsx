import { GitPullRequest } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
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
        title="No pull requests in this period"
        action={
          <ButtonLink
            to={teamSettingsPath(slug, teamId, 'integrations')}
            variant="outline"
          >
            Connect a repository
          </ButtonLink>
        }
      >
        Pull requests by Spotlight, people and bots show here. Please install
        the GitHub App on the team’s repositories.
      </EmptyState>
    </EmptyFrame>
  );
}
