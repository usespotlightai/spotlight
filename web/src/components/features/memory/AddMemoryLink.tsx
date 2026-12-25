import { useSearchParams } from 'react-router';

import { GitHubFileLink } from '@/components/features/memory/GitHubFileLink';
import { useMemorySets } from '@/hooks/api/useMemorySets';
import { t } from '@/lib/i18n';
import {
  filterOf,
  newMemoryUrl,
  setForScope,
  writableSource,
} from '@/lib/memory';

type AddMemoryLinkProps = {
  teamId: string;
};

export function AddMemoryLink({ teamId }: AddMemoryLinkProps) {
  const [params] = useSearchParams();
  const sets = useMemorySets(teamId).data ?? [];
  const source = writableSource(setForScope(filterOf(params), sets));

  if (!source) {
    return null;
  }

  return (
    <GitHubFileLink href={newMemoryUrl(source)}>
      {t('memory.addMemoryLink.addOnGitHub')}
    </GitHubFileLink>
  );
}
