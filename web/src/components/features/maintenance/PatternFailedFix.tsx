import { FixRevertedNote } from '@/components/features/maintenance/FixRevertedNote';
import { SearchHandOverNote } from '@/components/features/maintenance/SearchHandOverNote';
import {
  configFixUnappliedOf,
  fixRevertedOf,
  type Pattern,
  searchEndedOf,
  searchHandOverOf,
} from '@/lib/maintenance';

type PatternFailedFixProps = {
  teamId: string;
  pattern: Pattern;
};

// Why a waiting pattern waits again: its last station search ended without a change, a person reverted its fix, or its merged fix did not reach the runs.
export function PatternFailedFix({ teamId, pattern }: PatternFailedFixProps) {
  const handOver = searchHandOverOf(pattern);
  const searchEnded = searchEndedOf(pattern);
  const reverted = fixRevertedOf(pattern);
  const unapplied = configFixUnappliedOf(pattern);

  if (handOver !== null) {
    return <SearchHandOverNote teamId={teamId} handOver={handOver} />;
  }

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
