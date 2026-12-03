import { TriangleAlert } from 'lucide-react';

import { type AddressedCorrections, addressedWordsOf } from '@/lib/maintenance';
import { pullRequestOf } from '@/lib/pull-request-link';

type AddressedWarningProps = {
  addressed: AddressedCorrections;
};

function PullRequestNumber({ url }: { url: string }) {
  const { number, repository } = pullRequestOf(url);

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Pull request ${number} in ${repository}`}
      className="text-foreground underline underline-offset-2 hover:text-foreground/80"
    >
      #{number}
    </a>
  );
}

export function AddressedWarning({ addressed }: AddressedWarningProps) {
  const { lead, tail, check } = addressedWordsOf(addressed);

  return (
    <div
      role="status"
      className="flex items-start gap-2 text-muted-foreground text-sm leading-6"
    >
      <TriangleAlert
        aria-hidden
        className="mt-1 size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
      />
      <p>
        {lead} <PullRequestNumber url={addressed.pullRequest} />. {tail} Check
        whether <PullRequestNumber url={addressed.pullRequest} /> {check}
      </p>
    </div>
  );
}
