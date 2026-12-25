import {
  Bell,
  Blocks,
  ChevronLeft,
  KeyRound,
  LockKeyhole,
  Mail,
  Server,
  Settings2,
  Users,
} from 'lucide-react';
import { Link } from 'react-router';

import { SettingsNavGroup } from '@/components/shell/layout/SettingsNavGroup';
import { SIDEBAR_ROW_FOCUS } from '@/components/shell/layout/sidebar-row';
import { SidebarLink } from '@/components/shell/layout/SidebarLink';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCustomSettingsPages } from '@/hooks/api/useCustomSettingsPages';
import { useRunners } from '@/hooks/api/useRunners';
import type { CustomSettingsPageDto } from '@/lib/api';
import { emailsPath } from '@/lib/emails';
import { t } from '@/lib/i18n';
import { membersPath } from '@/lib/members';
import { notificationsPath } from '@/lib/notifications';
import { isAdmin, type Role } from '@/lib/role';
import { onlineCount, runnersPath } from '@/lib/runner';
import {
  apiAccessPath,
  customSettingsPagesIn,
  customSettingsPath,
  secretsPath,
  TEAM_SETTINGS_PAGES,
  teamSettingsPath,
  workspaceGeneralPath,
} from '@/lib/settings';
import type { Team } from '@/lib/team';
import { cn } from '@/lib/utils';

type SettingsSidebarProps = {
  slug: string;
  back: string;
  workspace: {
    readonly role: Role;
    readonly teams: readonly Team[];
  };
};

export function SettingsSidebar({
  slug,
  back,
  workspace,
}: SettingsSidebarProps) {
  const { data: fleet } = useRunners(slug);
  const { data: custom = [] } = useCustomSettingsPages();

  const customIn = (group: CustomSettingsPageDto['group']) =>
    customSettingsPagesIn(custom, group, workspace.role).map((page) => (
      <li key={page.id}>
        <SidebarLink to={customSettingsPath(slug, page.id)} icon={Blocks}>
          {page.label}
        </SidebarLink>
      </li>
    ));

  return (
    <>
      <div className="flex h-12 shrink-0 items-center">
        <Link
          to={back}
          className={cn(
            'flex h-8 w-full items-center gap-2 rounded-md px-2 font-medium text-foreground text-sm outline-none transition-colors hover:bg-sidebar-hover',
            SIDEBAR_ROW_FOCUS,
          )}
        >
          <ChevronLeft
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          {t('shell.settingsSidebar.backToApp')}
        </Link>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav
          aria-label={t('shell.settingsSidebar.settings')}
          className="min-h-full flex flex-col gap-4 pt-2"
        >
          <SettingsNavGroup heading={t('shell.settingsSidebar.account')}>
            <li>
              <SidebarLink to={emailsPath(slug)} icon={Mail}>
                {t('shell.settingsSidebar.emails')}
              </SidebarLink>
            </li>
            <li>
              <SidebarLink to={notificationsPath(slug)} icon={Bell}>
                {t('shell.settingsSidebar.notifications')}
              </SidebarLink>
            </li>
            {customIn('account')}
          </SettingsNavGroup>

          <SettingsNavGroup heading={t('shell.settingsSidebar.workspace')}>
            <li>
              <SidebarLink to={workspaceGeneralPath(slug)} icon={Settings2}>
                {t('shell.settingsSidebar.general')}
              </SidebarLink>
            </li>
            {isAdmin(workspace.role) && (
              <li>
                <SidebarLink to={membersPath(slug)} icon={Users}>
                  {t('shell.settingsSidebar.members')}
                </SidebarLink>
              </li>
            )}
            <li>
              <SidebarLink
                to={runnersPath(slug)}
                icon={Server}
                trailing={
                  <p className="text-xs">{fleet && onlineCount(fleet)}</p>
                }
              >
                {t('shell.settingsSidebar.runners')}
              </SidebarLink>
            </li>
            <li>
              <SidebarLink to={secretsPath(slug)} icon={LockKeyhole}>
                {t('shell.settingsSidebar.secrets')}
              </SidebarLink>
            </li>
            {isAdmin(workspace.role) && (
              <li>
                <SidebarLink to={apiAccessPath(slug)} icon={KeyRound}>
                  {t('shell.settingsSidebar.apiAccess')}
                </SidebarLink>
              </li>
            )}
            {customIn('workspace')}
          </SettingsNavGroup>

          {workspace.teams.map((team) => (
            <SettingsNavGroup key={team.id} heading={team.name}>
              {TEAM_SETTINGS_PAGES.map((page) => (
                <li key={page.id}>
                  <SidebarLink
                    to={teamSettingsPath(slug, team.id, page.id)}
                    icon={page.icon}
                  >
                    {page.label}
                  </SidebarLink>
                </li>
              ))}
            </SettingsNavGroup>
          ))}
        </nav>
      </ScrollArea>
    </>
  );
}
