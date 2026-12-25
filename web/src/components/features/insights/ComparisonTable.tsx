import type { ReactNode } from 'react';

import { t } from '@/lib/i18n';

type ComparisonRow = {
  readonly id: string;
  readonly label: string;
  readonly one: string;
  readonly other: string;
  readonly last: ReactNode;
};

type ComparisonTableProps = {
  label: string;
  slot: string;
  oneLabel: string;
  otherLabel: string;
  lastLabel: string;
  rows: readonly ComparisonRow[];
};

const VALUE = 'py-1.5 text-right text-foreground tabular-nums';

export function ComparisonTable({
  label,
  slot,
  oneLabel,
  otherLabel,
  lastLabel,
  rows,
}: ComparisonTableProps) {
  return (
    <table
      aria-label={label}
      data-slot={slot}
      className="w-full table-fixed text-xs"
    >
      <colgroup>
        <col />
        <col className="w-16" />
        <col className="w-16" />
        <col className="w-32" />
      </colgroup>
      <thead>
        <tr className="text-left text-muted-foreground">
          <th scope="col" className="py-1 font-normal">
            <span className="sr-only">
              {t('insights.comparisonTable.measure')}
            </span>
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            {oneLabel}
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            {otherLabel}
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            {lastLabel}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="border-border border-t-[0.5px]">
            <th
              scope="row"
              className="py-1.5 pr-2 text-left font-normal text-muted-foreground"
            >
              {row.label}
            </th>
            <td className={VALUE}>{row.one}</td>
            <td className={VALUE}>{row.other}</td>
            <td data-slot="verdict" className="py-1.5 pl-2 text-right">
              {row.last}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
