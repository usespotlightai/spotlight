import { useLocation } from 'react-router';

import { ConnectGitHub } from '@/components/features/integrations/ConnectGitHub';
import { ButtonLink } from '@/components/ui/button-link';
import { useGitHub } from '@/hooks/api/useGitHub';
import { installUrlFor } from '@/lib/github';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type InstallGitHubLinkProps = {
  slug: string;
  teamId: string;
};

export function InstallGitHubLink({ slug, teamId }: InstallGitHubLinkProps) {
  const here = useLocation();
  const { data: github } = useGitHub(slug);

  if (!nonEmpty(github?.installUrl)) {
    return null;
  }

  const installUrl = installUrlFor(github.installUrl, {
    slug,
    teamId,
    from: `${here.pathname}${here.search}`,
  });

  if (!github.connected) {
    return <ConnectGitHub slug={slug} installUrl={installUrl} />;
  }

  return (
    <ButtonLink href={installUrl} target="_self" variant="outline">
      {t('onboarding.installGitHubLink.configureOnGitHub')}
    </ButtonLink>
  );
}
