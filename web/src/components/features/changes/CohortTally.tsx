import { DiffStat } from '@/components/shared/DiffStat';
import {
  type ChangeStack,
  cohortTallyOf,
  type StackCohort,
} from '@/lib/change-stack';
import { t } from '@/lib/i18n';

type CohortTallyProps = {
  stack: ChangeStack;
  cohort: StackCohort;
};

export function CohortTally({ stack, cohort }: CohortTallyProps) {
  const tally = cohortTallyOf(stack, cohort);

  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span>{t('changes.files.count', { count: tally.files })}</span>
      <DiffStat added={tally.added} removed={tally.removed} always />
    </span>
  );
}
