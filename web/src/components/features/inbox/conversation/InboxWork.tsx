import { ContextDonut } from '@/components/features/inbox/conversation/ContextDonut';
import { StepsDisclosure } from '@/components/features/inbox/conversation/StepsDisclosure';
import { RunChanges } from '@/components/features/runs/RunChanges';
import { t } from '@/lib/i18n';
import { counted, formatShortDuration, type RunJournal } from '@/lib/inbox';

export function InboxWork({ journals }: { journals: readonly RunJournal[] }) {
  const steps = journals.flatMap((each) => each.steps);

  if (steps.length === 0) {
    return null;
  }

  const attempts = journals.length;
  const counts = t('inbox.stepsWork.steps', { count: steps.length });
  const ms = journals.reduce((all, each) => all + (each.ms ?? 0), 0);
  const spent = journals.map((each) => each.spent).filter(Boolean)[0];

  return (
    <StepsDisclosure
      steps={steps}
      label={
        <span className="flex flex-wrap items-center gap-x-3">
          <span className="whitespace-nowrap">
            {ms > 0
              ? t('inbox.inboxWork.workedForMs', {
                  ms: formatShortDuration(ms),
                })
              : t('inbox.inboxWork.worked')}
          </span>{' '}
          <span className="whitespace-nowrap">
            {attempts > 1
              ? t('inbox.inboxWork.stepsOverAttempts', {
                  steps: counts,
                  count: attempts,
                })
              : counts}
          </span>{' '}
          {spent && (
            <span
              className="flex items-center gap-1"
              title={t('inbox.inboxWork.tokensInContextUsedOf', {
                used: counted(spent.used),
                size: counted(spent.size),
              })}
            >
              <ContextDonut used={spent.used} size={spent.size} />
              {counted(spent.used)}/{counted(spent.size)}
            </span>
          )}
        </span>
      }
    >
      <RunChanges journals={journals} />
    </StepsDisclosure>
  );
}
