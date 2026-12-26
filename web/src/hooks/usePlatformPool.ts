import { useLocation } from 'react-router';

import { useCustomSettingsPages } from '@/hooks/api/useCustomSettingsPages';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { nonEmpty } from '@/lib/non-empty';
import { platformPoolPath, seesCustomSettingsPage } from '@/lib/settings';

export type PlatformPool = {
  readonly name: string;
  readonly description: string;
  // The page that turns the pool on and then leads back here, or null for a person whose role does not see it.
  readonly path: string | null;
};

// The platform pool that a workspace turns on itself, on a custom settings page. Null when the deployment has no such page, and until the role is known.
export function usePlatformPool(slug: string | undefined): PlatformPool | null {
  const here = useLocation();
  const { data: pages } = useCustomSettingsPages();
  const { data: workspace } = useWorkspace(slug);
  const page = pages?.find((each) => each.platformPool !== null);

  if (!page?.platformPool || !workspace || !nonEmpty(slug)) {
    return null;
  }

  return {
    ...page.platformPool,
    path: seesCustomSettingsPage(page, workspace.role)
      ? platformPoolPath(slug, page.id, `${here.pathname}${here.search}`)
      : null,
  };
}
