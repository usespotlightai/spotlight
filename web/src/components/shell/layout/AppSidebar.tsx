import type { ComponentProps } from 'react';

import { ConnectionNotice } from '@/components/shell/layout/ConnectionNotice';
import { SettingsSidebar } from '@/components/shell/layout/SettingsSidebar';
import { SidebarAccount } from '@/components/shell/layout/SidebarAccount';
import { SidebarSlide } from '@/components/shell/layout/SidebarSlide';
import { WorkspaceSidebar } from '@/components/shell/layout/WorkspaceSidebar';
import { useNewerBuild } from '@/hooks/api/useNewerBuild';
import { useSession } from '@/hooks/api/useSession';
import { useKeptWrites } from '@/hooks/useKeptWrites';
import { useOnline } from '@/hooks/useOnline';
import type { SlideFrom } from '@/hooks/useSlideFrom';
import { workspacePath } from '@/lib/workspace';

type AppSidebarProps = {
  slug: string;
  workspace: ComponentProps<typeof WorkspaceSidebar>['workspace'];
  inSettings: boolean;
  from: SlideFrom | null;
  leftAt: string | null;
  onSearch: () => void;
};

export function AppSidebar({
  slug,
  workspace,
  inSettings,
  from,
  leftAt,
  onSearch,
}: AppSidebarProps) {
  const { data: session } = useSession();
  const newer = useNewerBuild();
  const online = useOnline();
  const unsent = useKeptWrites();

  return (
    <>
      <SidebarSlide key={inSettings ? 'settings' : 'app'} from={from}>
        {inSettings ? (
          <SettingsSidebar
            slug={slug}
            back={leftAt ?? workspacePath(slug)}
            workspace={workspace}
          />
        ) : (
          <WorkspaceSidebar
            slug={slug}
            workspace={workspace}
            onSearch={onSearch}
          />
        )}
      </SidebarSlide>

      {(!online || unsent > 0) && (
        <ConnectionNotice online={online} unsent={unsent} />
      )}

      {session && (
        <SidebarAccount
          slug={slug}
          person={session.user}
          workspaceName={workspace.name}
          newer={newer}
        />
      )}
    </>
  );
}
