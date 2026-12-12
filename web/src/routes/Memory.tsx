import { useParams } from 'react-router';

import { AddMemoryLink } from '@/components/features/memory/AddMemoryLink';
import { MemoryFilterMenu } from '@/components/features/memory/MemoryFilterMenu';
import { TeamMemory } from '@/components/features/memory/TeamMemory';
import { TeamSectionPage } from '@/components/features/team/TeamSectionPage';
import { nonEmpty } from '@/lib/non-empty';

export function Memory() {
  const { slug, teamId } = useParams();

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  return (
    <TeamSectionPage
      section="memory"
      bordered={false}
      actions={
        <>
          <MemoryFilterMenu teamId={teamId} />
          <AddMemoryLink teamId={teamId} />
        </>
      }
    >
      <TeamMemory teamId={teamId} />
    </TeamSectionPage>
  );
}
