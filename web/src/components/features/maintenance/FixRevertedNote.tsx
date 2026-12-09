import { Undo2 } from 'lucide-react';

import { PullRequestLink } from '@/components/features/maintenance/PullRequestLink';
import { type FixRevert, fixRevertTailOf } from '@/lib/maintenance';

type FixRevertedNoteProps = {
  revert: FixRevert;
};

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
