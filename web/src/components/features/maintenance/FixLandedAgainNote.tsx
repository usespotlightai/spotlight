import { Redo2 } from 'lucide-react';

import { PullRequestLink } from '@/components/features/maintenance/PullRequestLink';
import { Translated } from '@/components/shared/Translated';
import type { FixLandedAgain } from '@/lib/maintenance';

type FixLandedAgainNoteProps = {
  landed: FixLandedAgain;
};

// What happened to the fix of a pattern that is fixed again: the revert of the earlier one, and the pull request that landed it again.
export function FixLandedAgainNote({ landed }: FixLandedAgainNoteProps) {
  const parts = {
    revert: <PullRequestLink href={landed.revertedBy} />,
    landed: <PullRequestLink href={landed.pullRequest} />,
  };

  return (
    <div className="flex items-start gap-2 text-muted-foreground text-sm leading-6">
      <Redo2 aria-hidden className="mt-1 size-3.5 shrink-0" />
      <p>
        {landed.reverted === null ? (
          <Translated
            message="maintenance.fixLandedAgainNote.landedAgain"
            parts={parts}
          />
        ) : (
          <Translated
            message="maintenance.fixLandedAgainNote.landedAgainWithFix"
            parts={{
              ...parts,
              fix: <PullRequestLink href={landed.reverted} />,
            }}
          />
        )}
      </p>
    </div>
  );
}
