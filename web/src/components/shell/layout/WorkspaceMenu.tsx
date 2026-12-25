import { ChevronsUpDown } from 'lucide-react';
import { Link, useNavigate } from 'react-router';

import { InitialAvatar } from '@/components/shared/avatar/InitialAvatar';
import { ShortcutKeys } from '@/components/shared/shortcut/ShortcutKeys';
import { LogOutMenuItem } from '@/components/shell/layout/LogOutMenuItem';
import { SIDEBAR_ROW_FOCUS } from '@/components/shell/layout/sidebar-row';
import { ThemeToggle } from '@/components/shell/layout/ThemeToggle';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSession } from '@/hooks/api/useSession';
import { useWorkspaces } from '@/hooks/api/useWorkspaces';
import { useActiveCommand } from '@/hooks/useActiveCommand';
import { useTheme } from '@/hooks/useTheme';
import { t } from '@/lib/i18n';
import { membersPath } from '@/lib/members';
import { settingsPath } from '@/lib/settings';
import { cn } from '@/lib/utils';
import { workspacePath } from '@/lib/workspace';

type WorkspaceMenuProps = {
  name: string;
  avatarUrl?: string | null;
  slug: string;
  admin?: boolean;
};

export function WorkspaceMenu({
  name,
  avatarUrl,
  slug,
  admin = false,
}: WorkspaceMenuProps) {
  const navigate = useNavigate();
  const { data: session } = useSession();
  const { data: workspaces } = useWorkspaces();
  const { theme, setTheme } = useTheme();
  const settingsKey = useActiveCommand({ id: 'go.settings' });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left outline-none transition-colors hover:bg-sidebar-hover data-[popup-open]:bg-sidebar-hover',
          SIDEBAR_ROW_FOCUS,
        )}
      >
        <InitialAvatar
          name={name}
          src={avatarUrl}
          className="bg-primary text-primary-foreground!"
        />
        <span className="truncate font-medium text-foreground text-sm">
          {name}
        </span>
        <ChevronsUpDown
          className="ml-auto size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className="min-w-56 origin-top"
      >
        <DropdownMenuItem
          closeOnClick
          render={<Link to={settingsPath(slug)} />}
        >
          {t('shell.workspaceMenu.settings')}
          {settingsKey && (
            <ShortcutKeys id="go.settings" plain className="ml-auto pl-4" />
          )}
        </DropdownMenuItem>

        {admin && (
          <DropdownMenuItem
            closeOnClick
            render={
              <Link to={membersPath(slug)}>
                {t('shell.workspaceMenu.inviteAndManageMembers')}
              </Link>
            }
          />
        )}

        <DropdownMenuSeparator />

        <ThemeToggle theme={theme} onChange={setTheme} />

        <DropdownMenuSeparator />

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {t('shell.workspaceMenu.switchWorkspace')}
          </DropdownMenuSubTrigger>

          <DropdownMenuSubContent className="min-w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate text-muted-foreground">
                {session?.user.email}
              </DropdownMenuLabel>

              <DropdownMenuRadioGroup
                value={slug}
                onValueChange={(next) => {
                  if (next !== slug) {
                    void navigate(workspacePath(String(next)));
                  }
                }}
              >
                {workspaces?.map((workspace) => (
                  <DropdownMenuRadioItem
                    key={workspace.id}
                    value={workspace.slug}
                  >
                    <InitialAvatar
                      name={workspace.name}
                      src={workspace.avatarUrl}
                      className="bg-primary text-primary-foreground!"
                    />
                    <span className="truncate">{workspace.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>

            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-muted-foreground">
                {t('shell.workspaceMenu.account')}
              </DropdownMenuLabel>

              <DropdownMenuItem
                closeOnClick
                render={
                  <a href="/workspaces/new" target="_blank" rel="noopener">
                    {t('shell.workspaceMenu.createOrJoinAWorkspace')}
                  </a>
                }
              />
            </DropdownMenuGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <LogOutMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
