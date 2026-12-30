import type { ReactNode } from 'react';

import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useLines } from '@/hooks/api/useLines';
import type { GoalTermsResponseDto } from '@/lib/api';
import { changedTerms, lineNamesOf } from '@/lib/goal';
import { t } from '@/lib/i18n';

type GoalTermsFactsProps = {
  teamId: string;
  terms: GoalTermsResponseDto;
  // The terms that hold now. With them, only what would change shows.
  instead?: GoalTermsResponseDto;
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="m-0 min-w-0 text-foreground text-sm">{children}</dd>
    </div>
  );
}

/** What a person approves in a goal. */
export function GoalTermsFacts({
  teamId,
  terms,
  instead,
}: GoalTermsFactsProps) {
  const { data: lines, isError } = useLines(teamId);
  const shows = instead
    ? changedTerms(instead, terms)
    : { doneWhen: true, lines: true, budget: true };

  return (
    <dl className="m-0 flex flex-col gap-3">
      {shows.doneWhen && (
        <Fact label={t('agents.goal.doneWhen')}>
          <MarkdownEditor
            key={terms.doneWhen}
            readOnly
            initialValue={terms.doneWhen}
            placeholder=""
            ariaLabel={t('agents.goal.doneWhen')}
            className="border-none bg-transparent p-0"
          />
        </Fact>
      )}
      {shows.lines && (
        <Fact label={t('agents.goal.lines')}>
          {lines
            ? lineNamesOf(terms, lines)
            : isError
              ? t('agents.goal.linesUnknown')
              : '\u00A0'}
        </Fact>
      )}
      {shows.budget && (
        <Fact label={t('agents.goal.budget')}>
          {instead
            ? t('agents.goal.budgetChange', {
                from: instead.budgetDollars,
                to: terms.budgetDollars,
              })
            : `$${terms.budgetDollars}`}
        </Fact>
      )}
    </dl>
  );
}
