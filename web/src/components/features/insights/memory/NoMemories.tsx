import { Spool } from 'lucide-react';

import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { ButtonLink } from '@/components/ui/button-link';
import { teamSectionPath } from '@/lib/team';

export function NoMemories({ slug, teamId }: { slug: string; teamId: string }) {
  return (
    <EmptyFrame>
      <EmptyState
        icon={Spool}
        title="No memories yet"
        action={
          <ButtonLink
            to={teamSectionPath(slug, teamId, 'memory')}
            variant="outline"
          >
            Open the team’s memory
          </ButtonLink>
        }
      >
        Memory use and run outcomes show here once the team has memories.
      </EmptyState>
    </EmptyFrame>
  );
}
