import { Plus } from 'lucide-react';
import { type ComponentProps, type ReactNode, useState } from 'react';

import { AsideList } from '@/components/features/agents/AsideList';
import { ButtonLink } from '@/components/ui/button-link';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { PagedList } from '@/hooks/api/usePagedList';
import { useTabLinkDrag } from '@/hooks/useTabLinkDrag';
import type { ChatSummaryResponseDto } from '@/lib/api';

const SHOWN_FIRST = 5;

type RecentChatsProps = Pick<
  ComponentProps<typeof AsideList>,
  'title' | 'icon' | 'what' | 'empty'
> & {
  list: PagedList<ChatSummaryResponseDto>;
  // Where a new one starts, also in a tab.
  start: { to: string; label: string; current?: boolean; tab: string };
  // Names what shows the rest.
  older: string;
  children: (chat: ChatSummaryResponseDto) => ReactNode;
};

/** Chats with an agent, and the way to a new one. The latest show first. */
export function RecentChats({
  list,
  start,
  older,
  children,
  ...section
}: RecentChatsProps) {
  const { holder, link } = useTabLinkDrag({
    path: start.tab,
    title: start.label,
  });
  const [all, setAll] = useState(false);
  const chats = list.data ?? [];
  const shown = all ? chats : chats.slice(0, SHOWN_FIRST);
  const more = all ? list.more.available : chats.length > shown.length;

  return (
    <AsideList
      {...section}
      action={
        <span {...holder}>
          <Tooltip>
            <TooltipTrigger
              iconOnly
              render={
                <ButtonLink
                  to={start.to}
                  {...link}
                  variant="ghost"
                  size="icon-md"
                  aria-label={start.label}
                  aria-current={start.current === true ? 'page' : undefined}
                  className="-mr-1.5 text-muted-foreground"
                />
              }
            >
              <Plus aria-hidden />
            </TooltipTrigger>
            <TooltipContent>{start.label}</TooltipContent>
          </Tooltip>
        </span>
      }
      query={list}
      footer={
        more && (
          <li>
            <button
              type="button"
              disabled={list.more.loading}
              onClick={() => (all ? list.more.load() : setAll(true))}
              className="-mx-2 flex h-7 w-[calc(100%+1rem)] items-center rounded-md pr-2 pl-7.5 text-muted-foreground text-xs outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
            >
              {older}
            </button>
          </li>
        )
      }
    >
      {shown.map(children)}
    </AsideList>
  );
}
