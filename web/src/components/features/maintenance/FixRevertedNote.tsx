import { Undo2 } from 'lucide-react';

import { type FixRevert, fixRevertTailOf } from '@/lib/maintenance';
import { pullRequestOf } from '@/lib/pull-request-link';

type FixRevertedNoteProps = {
  revert: FixRevert;
};

function PullRequestLink({ href }: { href: string }) {
  const { number, repository } = pullRequestOf(href);

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={`Pull request ${number} in ${repository}`}
      className="text-foreground underline underline-offset-2 hover:text-foreground/80"
    >
      #{number}
    </a>
  );
}

export function FixRevertedNote({ revert }: FixRevertedNoteProps) {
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
        The fix
        {revert.fix !== null && (
          <>
            {' in '}
            <PullRequestLink href={revert.fix} />
          </>
        )}{' '}
        was reverted in <PullRequestLink href={revert.pullRequest} />.{' '}
        {fixRevertTailOf(revert)}
      </p>
    </div>
  );
}
