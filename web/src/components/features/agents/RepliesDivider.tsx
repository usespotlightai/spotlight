import { t } from '@/lib/i18n';

/** Parts what a thread is about from the replies to it. */
export function RepliesDivider({ count }: { count: number }) {
  return (
    <div className="flex items-center gap-3 text-muted-foreground text-xs">
      {t('agents.threadPane.replies', { count })}
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
}
