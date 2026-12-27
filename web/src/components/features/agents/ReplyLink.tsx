import { MessageSquareReply } from 'lucide-react';

import { ICON_ACTION } from '@/components/shared/icon-action';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { newThreadId, panelSearch } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { timeOf } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type ReplyLinkProps = {
  // The message that the thread starts from.
  position: number;
  author: string;
  at: string;
  className: string;
};

// Beside the message, so it takes no room between two of them.
export function ReplyLink({ position, author, at, className }: ReplyLinkProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        iconOnly
        render={
          <TrailLink
            to={{ search: panelSearch({ thread: newThreadId(position) }) }}
            aria-label={t('agents.replyLink.to', {
              name: author,
              time: timeOf(at),
            })}
            className={cn(
              ICON_ACTION,
              'absolute opacity-0 hover:bg-accent focus-visible:opacity-100 group-hover/entry:opacity-100 pointer-coarse:opacity-100',
              className,
            )}
          >
            <MessageSquareReply aria-hidden />
          </TrailLink>
        }
      />
      <TooltipContent side="bottom" align="center">
        {t('agents.replyLink.reply')}
      </TooltipContent>
    </Tooltip>
  );
}
