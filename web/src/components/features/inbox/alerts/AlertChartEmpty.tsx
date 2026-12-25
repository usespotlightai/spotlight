import { t } from '@/lib/i18n';

export function AlertChartEmpty({ deleted }: { deleted: boolean }) {
  return (
    <p
      data-slot="alert-chart-empty"
      className="text-muted-foreground text-xs leading-5"
    >
      {deleted
        ? t('inbox.alertChartEmpty.theRunsBehindThisAlert')
        : t('inbox.alertChartEmpty.noRunBehindThisAlert')}
    </p>
  );
}
