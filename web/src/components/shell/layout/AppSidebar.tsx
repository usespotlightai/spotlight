import type { ComponentProps } from 'react';

import { SettingsSidebar } from '@/components/shell/layout/SettingsSidebar';
import { SidebarAccount } from '@/components/shell/layout/SidebarAccount';
import { SidebarSlide } from '@/components/shell/layout/SidebarSlide';
import { WorkspaceSidebar } from '@/components/shell/layout/WorkspaceSidebar';
import { useNewerBuild } from '@/hooks/api/useNewerBuild';
import { useSession } from '@/hooks/api/useSession';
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
