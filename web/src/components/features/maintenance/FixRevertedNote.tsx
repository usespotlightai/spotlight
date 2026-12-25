import { Undo2 } from 'lucide-react';

import { PullRequestLink } from '@/components/features/maintenance/PullRequestLink';
import { Translated } from '@/components/shared/Translated';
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
        {revert.fix === null ? (
          <Translated
            message="maintenance.fixRevertedNote.theFixWasReverted"
            parts={{ revert: <PullRequestLink href={revert.pullRequest} /> }}
          />
        ) : (
          <Translated
            message="maintenance.fixRevertedNote.theFixInWasReverted"
            parts={{
              fix: <PullRequestLink href={revert.fix} />,
              revert: <PullRequestLink href={revert.pullRequest} />,
            }}
          />
        )}{' '}
        {fixRevertTailOf(revert)}
      </p>
    </div>
  );
}
