import { t } from '@/lib/i18n';

export function ChatRunFailed({ reason }: { reason: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-medium text-destructive">
        {t('agent.chatRunFailed.runFailed')}
      </span>
      <span className="whitespace-pre-wrap break-words text-muted-foreground">
        {reason}
      </span>
    </div>
  );
}
