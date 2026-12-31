import type { ReactNode } from 'react';
import { useMatch, useParams } from 'react-router';

import { SettingUpWorkspace } from '@/components/features/onboarding/SettingUpWorkspace';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { CantReachServer } from '@/components/shell/auth/CantReachServer';
import { CommandPalette } from '@/components/shell/command/CommandPalette';
import { ShortcutSheet } from '@/components/shell/command/ShortcutSheet';
import { WorkspaceContextMenu } from '@/components/shell/context-menu/WorkspaceContextMenu';
import { AppSidebar } from '@/components/shell/layout/AppSidebar';
import { DashboardLayout } from '@/components/shell/layout/DashboardLayout';
import { PageAnnouncer } from '@/components/shell/layout/PageAnnouncer';
import { AppTabStrip } from '@/components/shell/tabs/AppTabStrip';
import { SplitDropZones } from '@/components/shell/tabs/SplitDropZones';
import { TabDrag } from '@/components/shell/tabs/TabDrag';
import { TabPane } from '@/components/shell/tabs/TabPane';
import { ButtonLink } from '@/components/ui/button-link';
import { useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useSettingUp } from '@/hooks/api/useSettingUp';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useAppTabs } from '@/hooks/useAppTabs';
import { useDesktopBadge } from '@/hooks/useDesktopBadge';
import { useDesktopCommands } from '@/hooks/useDesktopCommands';
import { useInboxNotifier } from '@/hooks/useInboxNotifier';
import { useLastPlace } from '@/hooks/useLastPlace';
import { useLiveStream } from '@/hooks/useLiveStream';
import { useLoadAhead } from '@/hooks/useLoadAhead';
import { useNarrowViewport } from '@/hooks/useNarrowViewport';
import { useSendingWrites } from '@/hooks/useSendingWrites';
import { useSlideFrom } from '@/hooks/useSlideFrom';
import { useTabLinks } from '@/hooks/useTabLinks';
import { useWorkspaceOverlays } from '@/hooks/useWorkspaceOverlays';
import { useWorkspaceTitle } from '@/hooks/useWorkspaceTitle';
import type { SplitSide } from '@/lib/app-tabs';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { waitingForServer } from '@/lib/server-outage';
import { WORKSPACE_URL_PREFIX } from '@/lib/workspace';

type WorkspaceProps = {
  pages: ReactNode;
};

export function Workspace({ pages }: WorkspaceProps) {
  const { slug } = useParams();
  const workspace = useWorkspace(slug);
  const inSettings = Boolean(useMatch('/w/:slug/settings/*'));
  const leftAt = useLastPlace(!inSettings);
  const settingUp = useSettingUp(slug, workspace.data);
  const slideFrom = useSlideFrom(inSettings);
  const tabs = useAppTabs(
    slug ?? '',
    useTeamsWithAgents(slug, workspace.data?.teams ?? []),
  );
  const narrow = useNarrowViewport();
  const overlays = useWorkspaceOverlays(slug, workspace.data?.teams);
  useLiveStream(useInboxNotifier());
  useSendingWrites();
  useLoadAhead(slug, workspace.data?.teams);
  useDesktopBadge(slug);
  useDesktopCommands(slug, tabs);
  useTabLinks(slug, (path) => tabs.openAt(path));
  const announced = useWorkspaceTitle(tabs, workspace.data?.name);
  const strip = (
    <AppTabStrip
      tabs={tabs.tabs}
      activeId={tabs.activeId}
      splitId={narrow ? null : tabs.splitId}
      onSelect={tabs.select}
      onClose={tabs.close}
      canGoBack={tabs.canGoBack}
      canGoForward={tabs.canGoForward}
      onOpen={tabs.open}
      onBack={tabs.back}
      onForward={tabs.forward}
    />
  );
  const paneOf = (id: string | undefined) => {
    const tab = tabs.tabs.find((each) => each.id === id);

    return (
      tab && (
        <TabPane
          key={tab.id}
          tab={tab}
          pages={pages}
          focused={tab.id === tabs.activeId}
          onFocus={() => tabs.focus(tab.id)}
          onVisit={tabs.visit}
          onTitle={tabs.titleFor(tab.id)}
        />
      )
    );
  };
  const paneIds = nonEmpty(tabs.panes.right)
    ? [tabs.panes.left, tabs.panes.right]
    : [tabs.panes.left];
  const dropSides = (index: number): SplitSide[] => {
    if (paneIds.length === 1 || narrow) {
      return paneIds[index] === tabs.activeId ? ['left', 'right'] : [];
    }

    return index > 0 ? ['right'] : ['left'];
  };
  const drag = {
    tabs: tabs.tabs,
    activeId: tabs.activeId,
    canPlace: tabs.canPlace,
    onMove: tabs.move,
    onPlace: tabs.place,
    onOpen: tabs.openAt,
  };

  if (!nonEmpty(slug)) {
    return null;
  }

  if (waitingForServer(workspace)) {
    return <CantReachServer onRetry={() => void workspace.refetch()} />;
  }

  if (failed(workspace)) {
    return (
      <TabDrag {...drag}>
        <DashboardLayout tabs={strip}>
          <PageNotice>
            <CouldNotLoad
              what={t('pages.workspace.loadErrorSubject')}
              retrying={workspace.isFetching}
              onRetry={() => void workspace.refetch()}
            />
          </PageNotice>
        </DashboardLayout>
      </TabDrag>
    );
  }

  if (!loading(workspace) && !workspace.data) {
    return (
      <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-4">
        <h1 className="font-medium text-2xl tracking-tight">
          {t('pages.workspace.notFoundTitle')}
        </h1>
        <p className="max-w-sm text-center text-muted-foreground text-sm">
          {t('pages.workspace.notFoundDescription', {
            address: `${WORKSPACE_URL_PREFIX}${slug}`,
          })}
        </p>
        <ButtonLink to="/workspaces/new" variant="outline">
          {t('pages.workspace.createWorkspace')}
        </ButtonLink>
      </main>
    );
  }

  if (settingUp && !inSettings) {
    return <SettingUpWorkspace />;
  }

  return (
    <WorkspaceContextMenu slug={slug} onOpenTab={(path) => tabs.openAt(path)}>
      <TabDrag {...drag}>
        <DashboardLayout
          sidebar={
            workspace.data && (
              <AppSidebar
                slug={slug}
                workspace={workspace.data}
                inSettings={inSettings}
                from={slideFrom}
                leftAt={leftAt}
                onSearch={() => overlays.search()}
              />
            )
          }
          tabs={strip}
          focused={tabs.panes.left === tabs.activeId ? 'main' : 'split'}
          onCollapse={(section) =>
            tabs.hidePane(section === 'main' ? 'left' : 'right')
          }
          panes={paneIds.map((id, index) => ({
            key: id,
            content: (
              <>
                {paneOf(id)}
                <SplitDropZones sides={dropSides(index)} />
              </>
            ),
          }))}
        />

        {workspace.data && (
          <CommandPalette
            slug={slug}
            workspace={workspace.data}
            {...overlays.palette}
          />
        )}

        <ShortcutSheet {...overlays.sheet} />

        <PageAnnouncer title={announced} />
      </TabDrag>
    </WorkspaceContextMenu>
  );
}
