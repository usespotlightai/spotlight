import { GithubLogo } from '@/components/shared/icons';
import { ButtonLink } from '@/components/ui/button-link';

type GitHubFileLinkProps = {
  href: string;
  children: string;
  size?: 'sm' | 'md';
  className?: string;
};

export function GitHubFileLink({
  href,
  children,
  size = 'md',
  className,
}: GitHubFileLinkProps) {
  return (
    <ButtonLink href={href} variant="outline" size={size} className={className}>
      <GithubLogo aria-hidden className="size-3.5" />
      {children}
    </ButtonLink>
  );
}
