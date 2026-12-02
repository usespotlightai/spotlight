import { useWindowTitle } from '@/hooks/useWindowTitle';
import { type AppTabs, activeTabOf, shownTitleOf } from '@/lib/app-tabs';
import { windowTitleOf } from '@/lib/tab-title';

export function useWorkspaceTitle(
  tabs: AppTabs,
  workspace: string | undefined,
): string {
  const shown = shownTitleOf(activeTabOf(tabs));
  const title = windowTitleOf(shown, workspace);
  useWindowTitle(title);

  return shown.title === null ? '' : title;
}
