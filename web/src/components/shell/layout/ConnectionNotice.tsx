import { CloudOff } from 'lucide-react';

import { t } from '@/lib/i18n';
import { unsentWords } from '@/lib/task-writes';

type ConnectionNoticeProps = {
  online: boolean;
  unsent: number;
};

export function ConnectionNotice({ online, unsent }: ConnectionNoticeProps) {
  return (
    <div
      role="status"
      data-slot="connection-notice"
      className="flex shrink-0 items-center gap-2.5 px-2 pt-2"
    >
      <span className="flex size-8 shrink-0 items-center justify-center">
        <CloudOff className="size-4 text-muted-foreground" aria-hidden />
      </span>

      <span className="flex min-w-0 flex-1 flex-col">
        {!online && (
          <span className="truncate text-sm">
            {t('shell.connectionNotice.offline')}
          </span>
        )}
        {unsent > 0 && (
          <span className="truncate text-muted-foreground text-xs">
            {unsentWords(unsent)}
          </span>
        )}
      </span>
    </div>
  );
}
