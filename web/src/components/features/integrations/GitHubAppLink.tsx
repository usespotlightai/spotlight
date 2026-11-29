import { ConnectGitHub } from '@/components/features/integrations/ConnectGitHub';
import { ButtonLink } from '@/components/ui/button-link';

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
      Manage on GitHub
    </ButtonLink>
  );
}
