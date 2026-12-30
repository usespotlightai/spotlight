import { File } from 'lucide-react';

import { TrailLink } from '@/components/shell/layout/TrailLink';
import { panelSearch } from '@/lib/agent-view';
import type { ArtifactResponseDto } from '@/lib/api';
import { versionOf } from '@/lib/artifact';
import { t } from '@/lib/i18n';

type ArtifactCardProps = {
  artifact: ArtifactResponseDto;
  // The version its message published. Without it, the latest.
  version?: number;
  // The page whose panel opens it. Without one, the page it is on.
  pageAt?: string;
  // The thread it is shown in, if any.
  threadId?: string;
};

export function ArtifactCard({
  artifact,
  version,
  pageAt,
  threadId,
}: ArtifactCardProps) {
  return (
    <TrailLink
      to={{
        pathname: pageAt,
        search: panelSearch({ thread: threadId, artifact: artifact.id }),
      }}
      className="flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm shadow-xs outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <File aria-hidden className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate text-foreground">
        {artifact.title}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs">
        {t('agents.artifactCard.version', {
          version: versionOf(artifact, version ?? null).number,
        })}
      </span>
    </TrailLink>
  );
}
