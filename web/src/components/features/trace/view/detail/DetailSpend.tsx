import { DetailProperty } from '@/components/features/trace/view/detail/DetailProperty';
import { t } from '@/lib/i18n';
import { spentOn } from '@/lib/inbox';
import type { TraceNode } from '@/lib/trace';

export function DetailSpend({ spend }: { spend: TraceNode['spend'] }) {
  if (spend === null) return null;
  if (!spend.known) {
    return (
      <DetailProperty name={t('trace.detailSpend.cost')}>
        {t('trace.detailSpend.unknown')}
      </DetailProperty>
    );
  }

  return (
    <>
      {spend.totalCost !== null && (
        <DetailProperty name={t('trace.detailSpend.cost')}>
          {spentOn(spend.totalCost)}
        </DetailProperty>
      )}
      {spend.meteredCost !== null && spend.meteredCost > 0 && (
        <DetailProperty name={t('trace.detailSpend.toolModels')}>
          {spentOn(spend.meteredCost)}
        </DetailProperty>
      )}
    </>
  );
}
