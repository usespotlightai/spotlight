import { Inbox } from 'lucide-react';

import { AgentNav } from '@/components/features/agents/AgentNav';
import { SidebarLink } from '@/components/shell/layout/SidebarLink';
import { SidebarSearch } from '@/components/shell/layout/SidebarSearch';
import { TeamNav } from '@/components/shell/layout/TeamNav';
import { WorkspaceMenu } from '@/components/shell/layout/WorkspaceMenu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useInbox } from '@/hooks/api/useInbox';
import { t } from '@/lib/i18n';
import { inboxPath, unreadCountOf } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { isAdmin, type Role } from '@/lib/role';
import type { Team } from '@/lib/team';

type WorkspaceSidebarProps = {
  slug: string;
  workspace: {
    readonly id: string;
    readonly name: string;
    readonly avatarUrl: string | null;
    readonly role: Role;
    readonly teams: readonly Team[];
  };
  onSearch: () => void;
};

export function WorkspaceSidebar({
  slug,
  workspace,
  onSearch,
}: WorkspaceSidebarProps) {
  const { data: waiting } = useInbox(slug);
  const teams = useTeamsWithAgents(slug, workspace.teams);
  const unseen = unreadCountOf(waiting ?? []);
  const unread =
    unseen > 0
      ? t('shell.workspaceSidebar.newCount', { count: unseen })
      : undefined;

  return (
    <>
      <div className="flex h-12 shrink-0 items-center">
        <WorkspaceMenu
          name={workspace.name}
          avatarUrl={workspace.avatarUrl}
          slug={slug}
          admin={isAdmin(workspace.role)}
        />
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav className="min-h-full flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-0.5">
            <SidebarSearch onOpen={onSearch} />
            <SidebarLink
              to={inboxPath(slug)}
              icon={Inbox}
              hint={unread}
              trailing={
                nonEmpty(unread) ? <p className="text-xs">{unread}</p> : null
              }
            >
              {t('shell.workspaceSidebar.inbox')}
            </SidebarLink>
          </div>

          <AgentNav slug={slug} teams={teams} />
          <TeamNav slug={slug} teams={teams} />
        </nav>
      </ScrollArea>
    </>
  );
}
