import { TrailLink } from '@/components/shell/layout/TrailLink';
import { memoryPath } from '@/lib/memory';

type MemoryKeyLinkProps = {
  slug: string;
  teamId: string;
  memoryKey: string;
};

export function MemoryKeyLink({ slug, teamId, memoryKey }: MemoryKeyLinkProps) {
  return (
    <TrailLink
      to={memoryPath(slug, teamId, memoryKey)}
      className="underline-offset-4 hover:text-foreground hover:underline"
    >
      {memoryKey}
    </TrailLink>
  );
}
