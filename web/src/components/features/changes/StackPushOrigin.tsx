import { type ChangeStack, shortCommit } from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type StackPushOriginProps = {
  stack: ChangeStack;
};

export function StackPushOrigin({ stack }: StackPushOriginProps) {
  if (!stack.push) {
    return null;
  }

  return (
    <span
      title={t('changes.stackPushOrigin.commitHead', {
        head: shortCommit(stack.push.head),
      })}
      className="hidden shrink-0 text-muted-foreground text-xs @md/pane:inline"
    >
      {nonEmpty(stack.push.pushedBy)
        ? t('changes.stackPushOrigin.pushedByPushedBy', {
            pushedBy: stack.push.pushedBy,
          })
        : t('changes.stackPushOrigin.pushedToThePullRequest')}
    </span>
  );
}
