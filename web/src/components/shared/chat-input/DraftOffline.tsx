import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { SharedDraft } from '@/hooks/useSharedDraft';
import { t } from '@/lib/i18n';

export function DraftOffline({ shared }: { shared: SharedDraft }) {
  if (shared.online) {
    return null;
  }

  return (
    <span className="ml-auto flex items-center">
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="text-muted-foreground text-xs outline-none" />
          }
        >
          {t('shared.draftOffline.offline')}
        </TooltipTrigger>
        <TooltipContent className="text-xs">
          {t('shared.draftOffline.yourChangesStayHereThey')}
        </TooltipContent>
      </Tooltip>
    </span>
  );
}
