import { ComparisonTable } from '@/components/features/insights/ComparisonTable';
import { DeltaGlyph } from '@/components/features/insights/DeltaGlyph';
import { t } from '@/lib/i18n';
import { comparedRows, type MeasureVerdict } from '@/lib/tally-comparison';

type TallyComparisonProps = {
  label: string;
  oneLabel: string;
  otherLabel: string;
  runs: { readonly one: number; readonly other: number };
  verdicts: readonly MeasureVerdict[];
};

export function TallyComparison({
  label,
  oneLabel,
  otherLabel,
  runs,
  verdicts,
}: TallyComparisonProps) {
  return (
    <ComparisonTable
      label={label}
      slot="tally-comparison"
      oneLabel={oneLabel}
      otherLabel={otherLabel}
      lastLabel={t('insights.tallyComparison.change')}
      rows={comparedRows(runs, verdicts).map((row) => ({
        id: row.id,
        label: row.label,
        one: row.one,
        other: row.other,
        last: row.delta ? (
          <DeltaGlyph delta={row.delta} />
        ) : (
          <span className="text-muted-foreground">–</span>
        ),
      }))}
    />
  );
}
