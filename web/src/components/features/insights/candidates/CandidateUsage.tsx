import { t } from '@/lib/i18n';
import type { UsageRow } from '@/lib/run-usage';

type CandidateUsageProps = {
  title: string;
  notes: readonly string[];
  rows: readonly UsageRow[];
};

const HEADINGS = [
  t('insights.candidateUsage.candidate'),
  t('insights.candidateUsage.live'),
  t('insights.candidateUsage.change'),
] as const;

export function CandidateUsage({ title, notes, rows }: CandidateUsageProps) {
  return (
    <span data-slot="candidate-usage" className="flex flex-col gap-1 py-1">
      <span className="font-medium">{title}</span>
      {notes.map((note) => (
        <span key={note}>{note}</span>
      ))}
      <span className="grid grid-cols-[auto_repeat(3,minmax(0,auto))] gap-x-3 gap-y-0.5">
        <span aria-hidden />
        {HEADINGS.map((heading) => (
          <span
            key={heading}
            className="whitespace-nowrap text-right text-popover-foreground/70"
          >
            {heading}
          </span>
        ))}
        {rows.map((row) => (
          <span key={row.label} className="contents">
            <span className="whitespace-nowrap text-popover-foreground/70">
              {row.label}
            </span>
            <span className="text-right tabular-nums">{row.candidate}</span>
            <span className="text-right tabular-nums">{row.live}</span>
            <span className="text-right tabular-nums">{row.change}</span>
          </span>
        ))}
      </span>
    </span>
  );
}
