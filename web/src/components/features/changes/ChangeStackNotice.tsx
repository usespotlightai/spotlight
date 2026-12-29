import { CircleDashed, Layers, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { StackWaitText } from '@/components/features/changes/StackWaitText';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { useGenerateStackAgain } from '@/hooks/api/useGenerateStackAgain';
import { useElapsed } from '@/hooks/useElapsed';
import type { ChangeStack } from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { useStackTeam } from '@/lib/review-context';
import { isStackHeld } from '@/lib/stack-wait';

export interface StackNoticeBack {
  readonly to: string;
  readonly label: string;
}

type ChangeStackNoticeProps = {
  stack: ChangeStack | null;
  back: StackNoticeBack | null;
};

const LONGER_THAN_USUAL_MS = 30 * 60_000;

function StackGenerating({ stack }: { stack: ChangeStack }) {
  const { awaitingDraftSince } = stack;
  // An old server does not send it.
  const since =
    typeof awaitingDraftSince === 'string'
      ? Date.parse(awaitingDraftSince)
      : null;
  const elapsed = useElapsed(`${stack.id} ${since}`, since);
  const hunks = stack.files.reduce(
    (total, file) => total + file.hunks.length,
    0,
  );

  return (
    <Notice>
      <EmptyState
        icon={CircleDashed}
        title={t('changes.changeStackNotice.generatingTitle')}
      >
        {since !== null && elapsed >= LONGER_THAN_USUAL_MS
          ? t('changes.changeStackNotice.takesLonger')
          : t('changes.changeStackNotice.generatingDescription', {
              hunks: t('changes.hunks.count', { count: hunks }),
              files: t('changes.files.count', { count: stack.files.length }),
            })}
      </EmptyState>
    </Notice>
  );
}

function StackFailed({ stack, back }: { stack: ChangeStack; back: ReactNode }) {
  const teamId = useStackTeam();
  const generating = useGenerateStackAgain();

  return (
    <Notice>
      <EmptyState
        icon={TriangleAlert}
        title={t('changes.changeStackNotice.errorTitle')}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {stack.canGenerateAgain && nonEmpty(teamId) && (
              <Button
                disabled={generating.isPending}
                onClick={() => generating.mutate({ teamId, stackId: stack.id })}
              >
                {t('changes.changeStackNotice.generateAgain')}
              </Button>
            )}
            {back}
          </div>
        }
      >
        {stack.failure ?? t('changes.changeStackNotice.errorDescription')}
      </EmptyState>
    </Notice>
  );
}

export function ChangeStackNotice({
  stack,
  back: target,
}: ChangeStackNoticeProps) {
  const back = target && (
    <ButtonLink to={target.to} variant="outline">
      {target.label}
    </ButtonLink>
  );

  // An old server does not send it, and says a hold alone.
  const waitsFor = stack?.waitsFor ?? null;

  if (stack?.state === 'generating' && waitsFor !== null) {
    return (
      <Notice>
        <EmptyState
          icon={CircleDashed}
          title={
            isStackHeld(waitsFor)
              ? t('changes.changeStackNotice.onHold')
              : t('changes.changeStackNotice.waiting')
          }
        >
          <StackWaitText wait={waitsFor} />
        </EmptyState>
      </Notice>
    );
  }

  if (stack?.state === 'generating' && stack.waiting !== null) {
    return (
      <Notice>
        <EmptyState
          icon={CircleDashed}
          title={t('changes.changeStackNotice.onHold')}
        >
          {stack.waiting}
        </EmptyState>
      </Notice>
    );
  }

  if (stack?.state === 'generating') {
    return <StackGenerating stack={stack} />;
  }

  if (stack?.state === 'failed') {
    return <StackFailed key={stack.id} stack={stack} back={back} />;
  }

  return (
    <Notice>
      <EmptyState
        icon={Layers}
        title={t('changes.changeStackNotice.emptyTitle')}
        action={back}
      >
        {t('changes.changeStackNotice.emptyDescription')}
      </EmptyState>
    </Notice>
  );
}
