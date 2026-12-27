import { useState } from 'react';

import { FileThread } from '@/components/features/changes/FileThread';
import { LayerFileDiff } from '@/components/features/changes/LayerFileDiff';
import { LayerFileHeader } from '@/components/features/changes/LayerFileHeader';
import { FileDecisions } from '@/components/features/decisions/FileDecisions';
import { COLLAPSE_MS, Collapsible } from '@/components/shared/Collapsible';
import { useDelayedValue } from '@/hooks/useDelayedValue';
import { type LayerFile, tallyOf } from '@/lib/change-stack';
import { commentText, useKeptTexts } from '@/lib/kept-texts';
import { useReviewing } from '@/lib/review-context';

type LayerFileCardProps = {
  placed: LayerFile;
  open: boolean;
  onToggle: () => void;
};

export function LayerFileCard({ placed, open, onToggle }: LayerFileCardProps) {
  const { file, hunks, note } = placed;
  const tally = tallyOf(hunks);
  const reviewing = useReviewing();
  const kept = useKeptTexts();
  const [replying, setReplying] = useState(
    () => kept?.has(commentText(reviewing?.repository ?? null, file)) ?? false,
  );
  const mounted = useDelayedValue(open || null, COLLAPSE_MS) !== null;

  const comment = () => {
    if (!open) {
      onToggle();
    }
    setReplying(true);
  };

  return (
    <article
      aria-label={file.path}
      className="overflow-hidden rounded-lg border-[0.5px] border-border bg-card"
    >
      <LayerFileHeader
        file={file}
        tally={tally}
        open={open}
        onToggle={onToggle}
        onComment={reviewing ? comment : undefined}
      />

      <Collapsible open={open} appear={false}>
        <FileThread
          path={file.path}
          note={note}
          replying={replying}
          onReplying={setReplying}
        />

        <FileDecisions path={file.path} />

        <LayerFileDiff
          file={file}
          hunks={hunks}
          mounted={mounted}
          lines={tally.added + tally.removed}
        />
      </Collapsible>
    </article>
  );
}
