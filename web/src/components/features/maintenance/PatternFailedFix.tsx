import { FixRevertedNote } from '@/components/features/maintenance/FixRevertedNote';
import {
  configFixUnappliedOf,
  fixRevertedOf,
  type Pattern,
  searchEndedOf,
} from '@/lib/maintenance';

type PatternFailedFixProps = {
  pattern: Pattern;
  // A notice beside the pattern says why its search ended or its fix was reverted, so then only an unapplied config fix shows.
  linked: boolean;
};

// Why a waiting pattern waits again: its last station search ended without a change, a person reverted its fix, or its merged fix did not reach the runs.
export function PatternFailedFix({ pattern, linked }: PatternFailedFixProps) {
  const searchEnded = linked ? null : searchEndedOf(pattern);
  const reverted = linked ? null : fixRevertedOf(pattern);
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
