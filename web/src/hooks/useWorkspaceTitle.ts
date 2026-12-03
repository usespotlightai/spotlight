import { useWindowTitle } from '@/hooks/useWindowTitle';
import { activeTabOf, type ShownTabs, shownTitleOf } from '@/lib/app-tabs';
import { windowTitleOf } from '@/lib/tab-title';

export function useWorkspaceTitle(
  tabs: ShownTabs,
  workspace: string | undefined,
): string {
  const shown = shownTitleOf(activeTabOf(tabs));
  const title = windowTitleOf(shown, workspace);
  useWindowTitle(title);

  return shown.title === null ? '' : title;
}
