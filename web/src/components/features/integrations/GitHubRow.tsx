import { useLocation } from 'react-router';

import { GitHubAppLink } from '@/components/features/integrations/GitHubAppLink';
import { GitHubDetails } from '@/components/features/integrations/GitHubDetails';
import { IntegrationRowFrame } from '@/components/features/integrations/IntegrationRowFrame';
import GithubLogo from '@/components/shared/icons/GithubLogo';
import { WarningTooltip } from '@/components/shared/WarningTooltip';
import { useLines } from '@/hooks/api/useLines';
import { useRepositories } from '@/hooks/api/useRepositories';
import { inaccessibleOf, installUrlFor } from '@/lib/github';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type GitHubRowProps = {
  slug: string;
  teamId: string;
  installUrl: string | null;
  connected: boolean;
};

export function GitHubRow({
  slug,
  teamId,
  installUrl,
  connected,
}: GitHubRowProps) {
  const here = useLocation();
  const repositories = useRepositories(connected ? slug : undefined);
  const lines = useLines(teamId);
  const accessible = (repositories.data ?? []).map((each) => each.fullName);
  const used = [
    ...new Set(
      (lines.data ?? []).flatMap((line) =>
        line.repositories.map((each) => each.fullName),
      ),
    ),
  ].sort();
  const inaccessible =
    connected && repositories.data
      ? inaccessibleOf(used, accessible)
      : new Set();
  const href = nonEmpty(installUrl)
    ? installUrlFor(installUrl, {
        slug,
        teamId,
        from: `${here.pathname}${here.search}`,
      })
    : null;

  return (
    <IntegrationRowFrame
      slot="github"
      logo={
        <GithubLogo className="size-5 shrink-0 text-foreground" aria-hidden />
      }
      name="GitHub"
      mark={
        inaccessible.size > 0 && (
          <WarningTooltip
            tone="destructive"
            label={t('integrations.gitHubRow.repositoriesNotAccessible')}
            tooltip={t('integrations.gitHubRow.cannotAccess', {
              repositories: [...inaccessible].join(', '),
            })}
          />
        )
      }
      summary={
        !connected
          ? t('integrations.gitHubRow.notInstalledOnThisTeams')
          : repositories.data
            ? t('integrations.gitHubRow.canAccess', {
                count: accessible.length,
              })
            : t('integrations.gitHubRow.worksInThisTeamsRepositories')
      }
      need={
        !connected &&
        nonEmpty(href) && (
          <GitHubAppLink slug={slug} href={href} installed={false} />
        )
      }
    >
      <GitHubDetails
        slug={slug}
        installed={connected}
        href={href}
        accessible={accessible}
        used={used}
      />
    </IntegrationRowFrame>
  );
}
