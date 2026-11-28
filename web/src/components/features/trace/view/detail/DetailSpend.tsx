import { DetailProperty } from '@/components/features/trace/view/detail/DetailProperty';
import { spentOn } from '@/lib/inbox';
import type { TraceNode } from '@/lib/trace';

export function DetailSpend({ spend }: { spend: TraceNode['spend'] }) {
  if (spend === null) return null;
  if (!spend.known) {
    return <DetailProperty name="Cost">Unknown</DetailProperty>;
  }

  return (
    <>
      {spend.totalCost !== null && (
        <DetailProperty name="Cost">{spentOn(spend.totalCost)}</DetailProperty>
      )}
      {spend.meteredCost !== null && spend.meteredCost > 0 && (
        <DetailProperty name="Tool models">
          {spentOn(spend.meteredCost)}
        </DetailProperty>
      )}
    </>
  );
}
