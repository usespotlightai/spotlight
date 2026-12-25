import { useState } from 'react';
import { Link } from 'react-router';

import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { LogOutMenuItem } from '@/components/shell/layout/LogOutMenuItem';
import { SIDEBAR_ROW_FOCUS } from '@/components/shell/layout/sidebar-row';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { SessionUser } from '@/hooks/api/useSession';
import { updateApp } from '@/lib/app-update';
import { DOCS_URL } from '@/lib/docs';
import { emailsPath } from '@/lib/emails';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type SidebarAccountProps = {
  slug: string;
  person: SessionUser;
  workspaceName: string;
  newer: boolean;
};

export function SidebarAccount({
  slug,
  person,
  workspaceName,
  newer,
}: SidebarAccountProps) {
  const [updating, setUpdating] = useState(false);

  return (
    <div
      data-slot="sidebar-account"
      className="flex shrink-0 items-center gap-1 pt-2"
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={person.name}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1 text-left outline-none transition-colors hover:bg-sidebar-hover data-[popup-open]:bg-sidebar-hover',
            SIDEBAR_ROW_FOCUS,
          )}
        >
          <PersonAvatar person={person} size="md" />

          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground text-sm">
              {person.name}
            </span>
            <span className="truncate text-muted-foreground text-xs">
              {workspaceName}
            </span>
          </span>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={6}
          className="min-w-56"
        >
          <DropdownMenuItem
            closeOnClick
            render={
              <Link to={emailsPath(slug)}>
                {t('shell.sidebarAccount.accountSettings')}
              </Link>
            }
          />
          <DropdownMenuItem
            closeOnClick
            render={
              <a href={DOCS_URL} target="_blank" rel="noopener">
                {t('shell.sidebarAccount.docs')}
              </a>
            }
          />

          <DropdownMenuSeparator />

          <LogOutMenuItem />
        </DropdownMenuContent>
      </DropdownMenu>

      {newer && (
        <Button
          size="sm"
          className="mr-2"
          disabled={updating}
          onClick={() => {
            setUpdating(true);
            void updateApp().finally(() => setUpdating(false));
          }}
        >
          {updating
            ? t('shell.sidebarAccount.updating')
            : t('shell.sidebarAccount.update')}
        </Button>
      )}
    </div>
  );
}
