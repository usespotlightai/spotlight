import { Undo2 } from 'lucide-react';

import { type FixRevert, fixRevertWordsOf } from '@/lib/maintenance';
import { pullRequestOf } from '@/lib/pull-request-link';

type FixRevertedNoteProps = {
  revert: FixRevert;
};

export function FixRevertedNote({ revert }: FixRevertedNoteProps) {
  const { lead, tail } = fixRevertWordsOf(revert);
  const { number, repository } = pullRequestOf(revert.pullRequest);

  return (
    <div
      role="status"
      className="flex items-start gap-2 text-muted-foreground text-sm leading-6"
    >
      <Undo2
        aria-hidden
        className="mt-1 size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
      />
      <p>
        {lead}{' '}
        <a
          href={revert.pullRequest}
          target="_blank"
          rel="noreferrer"
          aria-label={`Pull request ${number} in ${repository}`}
          className="text-foreground underline underline-offset-2 hover:text-foreground/80"
        >
          #{number}
        </a>
        . {tail}
      </p>
    </div>
  );
}
