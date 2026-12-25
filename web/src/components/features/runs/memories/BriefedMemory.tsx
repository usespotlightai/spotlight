import { GitHubFileLink } from '@/components/features/memory/GitHubFileLink';
import { MemoryCard } from '@/components/features/runs/memories/MemoryCard';
import { MemoryKeyLink } from '@/components/features/runs/memories/MemoryKeyLink';
import { t } from '@/lib/i18n';
import { type Memory, memoryFileUrl } from '@/lib/memory';

type BriefedMemoryProps = {
  slug: string;
  teamId: string;
  memory: Memory;
};

export function BriefedMemory({ slug, teamId, memory }: BriefedMemoryProps) {
  const deletion =
    memory.stoodUntil === null ? memoryFileUrl(memory, 'delete') : null;

  return (
    <MemoryCard
      slot="run-briefed-memory"
      body={memory.body}
      about={[
        <MemoryKeyLink
          key="key"
          slug={slug}
          teamId={teamId}
          memoryKey={memory.key}
        />,
      ]}
      action={
        deletion !== null && (
          <GitHubFileLink size="sm" href={deletion}>
            {t('runs.briefedMemory.deleteMemory')}
          </GitHubFileLink>
        )
      }
    />
  );
}
