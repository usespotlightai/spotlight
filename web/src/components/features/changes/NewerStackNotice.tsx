import { StackWaitText } from '@/components/features/changes/StackWaitText';
import { Button } from '@/components/ui/button';
import type { ChangeStack } from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { useReviewing } from '@/lib/review-context';

type NewerStackNoticeProps = {
  newer: Pick<ChangeStack, 'state' | 'waiting' | 'waitsFor' | 'failure'>;
  onShow: () => void;
};

const stateOf = ({
  state,
  waiting,
  waitsFor,
  failure,
}: NewerStackNoticeProps['newer']) => {
  if (state === 'failed') {
    return t('changes.newerStackNotice.failed', {
      reason: failure ?? t('changes.changeStackNotice.errorDescription'),
    });
  }
  if (state === 'ready') {
    return t('changes.newerStackNotice.ready');
  }

  // An old server does not send it, and says a hold alone.
  if (waitsFor) {
    return <StackWaitText wait={waitsFor} />;
  }

  return waiting ?? t('changes.newerStackNotice.generating');
};

export function NewerStackNotice({ newer, onShow }: NewerStackNoticeProps) {
  const generating = newer.state === 'generating';
  const commenting = Boolean(useReviewing()?.composing);

  return (
    <div className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-border border-b-[0.5px] px-4 py-2">
      <p role="status" className="min-w-0 text-muted-foreground text-xs">
        <span className="font-medium text-foreground">
          {t('changes.newerStackNotice.title')}
        </span>{' '}
        {!generating && commenting
          ? t('changes.newerStackNotice.commenting')
          : stateOf(newer)}
      </p>

      {!generating && !commenting && (
        <Button variant="outline" className="shrink-0" onClick={onShow}>
          {t('changes.newerStackNotice.show')}
        </Button>
      )}
    </div>
  );
}
