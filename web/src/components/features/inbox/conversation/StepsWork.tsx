import { StepsDisclosure } from '@/components/features/inbox/conversation/StepsDisclosure';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import { t } from '@/lib/i18n';
import type { JournalStep } from '@/lib/inbox';

type StepsWorkProps = {
  steps: readonly JournalStep[];
  live: boolean;
};

const stepsLabel = (verb: string, count: number) => (
  <span className="flex flex-wrap items-center gap-x-3">
    <span>{verb}</span> <span>{t('inbox.stepsWork.stepCount', { count })}</span>
  </span>
);

export function StepsWork({ steps, live }: StepsWorkProps) {
  return (
    <StepsDisclosure
      steps={steps}
      live={live}
      label={stepsLabel(
        live ? t('inbox.stepsWork.working') : t('inbox.stepsWork.worked'),
        steps.length,
      )}
    />
  );
}

export function StepsWorkPending({ count }: { count: number }) {
  return (
    <div className="py-1.5" aria-busy="true">
      <DisclosureToggle
        open={false}
        onToggle={() => {}}
        disabled
        className="pointer-coarse:min-h-8"
      >
        {stepsLabel(t('inbox.stepsWork.loading'), count)}
      </DisclosureToggle>
    </div>
  );
}
