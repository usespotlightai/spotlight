import { useParams } from 'react-router';

import { NotFound } from '@/components/shared/NotFound';
import { t } from '@/lib/i18n';
import { inboxPath } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

// An address in the workspace that no page has.
export function WorkspacePageNotFound() {
  const { slug } = useParams();

  if (!nonEmpty(slug)) {
    return null;
  }

  return (
    <NotFound
      title={t('pages.workspacePageNotFound.pageNotFound')}
      to={inboxPath(slug)}
      action={t('pages.workspacePageNotFound.openTheInbox')}
    >
      {t('pages.workspacePageNotFound.spotlightHasNoPageAt')}
    </NotFound>
  );
}
