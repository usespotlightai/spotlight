import { t } from '@/lib/i18n';
import { pullRequestOf } from '@/lib/pull-request-link';

// A pull request on GitHub, shown by its number.
export function PullRequestLink({ href }: { href: string }) {
  const { number, repository } = pullRequestOf(href);

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={t(
        'maintenance.pullRequestLink.pullRequestNumberInRepository',
        { number, repository },
      )}
      className="text-foreground underline underline-offset-2 hover:text-foreground/80"
    >
      #{number}
    </a>
  );
}
