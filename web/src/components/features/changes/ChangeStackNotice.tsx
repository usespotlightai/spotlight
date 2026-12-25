import { CircleDashed, Layers, TriangleAlert } from 'lucide-react';

import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { ButtonLink } from '@/components/ui/button-link';
import type { ChangeStack } from '@/lib/change-stack';
import { t } from '@/lib/i18n';

export interface StackNoticeBack {
  readonly to: string;
  readonly label: string;
}

type ChangeStackNoticeProps = {
  stack: ChangeStack | null;
  back: StackNoticeBack | null;
};

export function ChangeStackNotice({
  stack,
  back: target,
}: ChangeStackNoticeProps) {
  const back = target && (
    <ButtonLink to={target.to} variant="outline">
      {target.label}
    </ButtonLink>
  );

  if (stack?.state === 'generating' && stack.waiting !== null) {
    return (
      <Notice>
        <EmptyState
          icon={CircleDashed}
          title={t('changes.changeStackNotice.changeStackOnHold')}
        >
          {stack.waiting}
        </EmptyState>
      </Notice>
    );
  }

  if (stack?.state === 'generating') {
    const hunks = stack.files.reduce(
      (total, file) => total + file.hunks.length,
      0,
    );

    return (
      <Notice>
        <EmptyState
          icon={CircleDashed}
          title={t('changes.changeStackNotice.generatingTheChangeStack')}
        >
          {t('changes.changeStackNotice.grouping', {
            hunks: t('changes.hunks.count', { count: hunks }),
            files: t('changes.files.count', { count: stack.files.length }),
          })}
        </EmptyState>
      </Notice>
    );
  }

  if (stack?.state === 'failed') {
    return (
      <Notice>
        <EmptyState
          icon={TriangleAlert}
          title={t('changes.changeStackNotice.sorryTheChangeStackCouldnt')}
          action={back}
        >
          {stack.failure ??
            t('changes.changeStackNotice.generationStoppedBeforeItFinished')}
        </EmptyState>
      </Notice>
    );
  }

  return (
    <Notice>
      <EmptyState
        icon={Layers}
        title={t('changes.changeStackNotice.noChangeStackYet')}
        action={back}
      >
        {t('changes.changeStackNotice.aStackAppearsHereWhen')}
      </EmptyState>
    </Notice>
  );
}
