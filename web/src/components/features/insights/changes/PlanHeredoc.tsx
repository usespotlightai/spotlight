import { PlanRow } from '@/components/features/insights/changes/PlanRow';
import type { PlanEntry } from '@/lib/config-plan';
import { t } from '@/lib/i18n';

const HEREDOC_END = 'EOT';

type PlanHeredocProps = {
  entry: Extract<PlanEntry, { kind: 'text' }>;
  width: number;
};

export function PlanHeredoc({ entry, width }: PlanHeredocProps) {
  return (
    <li>
      <ul>
        <PlanRow mark={entry.mark}>
          {`${entry.name.padEnd(width)} = <<-EOT`}
        </PlanRow>
        {entry.lines.map((line, at) =>
          'hidden' in line ? (
            // oxlint-disable-next-line react/no-array-index-key -- lines keep their order
            <PlanRow key={at} depth={1}>
              <span className="text-muted-foreground">
                {t('insights.planHeredoc.unchangedLinesHidden', {
                  count: line.hidden,
                })}
              </span>
            </PlanRow>
          ) : (
            // oxlint-disable-next-line react/no-array-index-key -- lines keep their order
            <PlanRow key={at} mark={line.mark} depth={1} toned>
              {line.text || ' '}
            </PlanRow>
          ),
        )}
        <PlanRow>{HEREDOC_END}</PlanRow>
      </ul>
    </li>
  );
}
