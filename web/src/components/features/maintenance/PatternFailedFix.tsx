import { FixRevertedNote } from '@/components/features/maintenance/FixRevertedNote';
import {
  configFixUnappliedOf,
  fixRevertedOf,
  type Pattern,
  searchEndedOf,
} from '@/lib/maintenance';

type PatternFailedFixProps = {
  pattern: Pattern;
};

// Why a waiting pattern waits again: its last station search ended without a change, a person reverted its fix, or its merged fix did not reach the runs.
export function PatternFailedFix({ pattern }: PatternFailedFixProps) {
  const searchEnded = searchEndedOf(pattern);
  const reverted = fixRevertedOf(pattern);
  const unapplied = configFixUnappliedOf(pattern);

  if (searchEnded !== null) {
    return <p className="text-muted-foreground text-sm">{searchEnded}</p>;
  }

  if (reverted !== null) {
    return <FixRevertedNote revert={reverted} />;
  }

  return unapplied === null ? null : (
    <p className="text-muted-foreground text-sm">{unapplied}</p>
  );
}
