import { ConnectGitHub } from '@/components/features/integrations/ConnectGitHub';
import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';

type GitHubAppLinkProps = {
  slug: string;
  href: string;
  installed: boolean;
};

export function GitHubAppLink({ slug, href, installed }: GitHubAppLinkProps) {
  if (!installed) {
    return <ConnectGitHub slug={slug} installUrl={href} align="end" />;
  }

  return (
    <ButtonLink href={href} target="_self" variant="outline">
      {t('integrations.gitHubAppLink.manageOnGitHub')}
    </ButtonLink>
  );
}
