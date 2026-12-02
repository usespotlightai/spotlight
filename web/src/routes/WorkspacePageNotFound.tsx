import { useParams } from 'react-router';

import { NotFound } from '@/components/shared/NotFound';
import { inboxPath } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

// An address in the workspace that no page has (QA R6-40).
export function WorkspacePageNotFound() {
  const { slug } = useParams();

  if (!nonEmpty(slug)) {
    return null;
  }

  return (
    <NotFound
      title="Page not found"
      to={inboxPath(slug)}
      action="Open the inbox"
    >
      Spotlight has no page at that address.
    </NotFound>
  );
}
