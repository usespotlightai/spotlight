import { File } from 'lucide-react';
import type { ReactNode } from 'react';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { Notice } from '@/components/shared/Notice';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  useArtifactAddress,
  useArtifactText,
  useDownloadArtifact,
} from '@/hooks/api/useArtifactContent';
import type { ArtifactVersionResponseDto } from '@/lib/api';
import { canShow } from '@/lib/artifact';
import { t } from '@/lib/i18n';

type ArtifactContentProps = {
  teamId: string;
  artifactId: string;
  title: string;
  version: ArtifactVersionResponseDto;
};

type Loaded<T> = {
  data: T | undefined;
  isError: boolean;
  isFetching: boolean;
  refetch: () => unknown;
};

function Content<T>({
  loaded,
  title,
  children,
}: {
  loaded: Loaded<T>;
  title: string;
  children: (data: T) => ReactNode;
}) {
  if (loaded.data !== undefined) {
    return children(loaded.data);
  }

  if (loaded.isError) {
    return (
      <Notice>
        <CouldNotLoad
          what={t('agents.artifactContent.loadError', { title })}
          retrying={loaded.isFetching}
          onRetry={() => void loaded.refetch()}
        />
      </Notice>
    );
  }

  return (
    <div
      role="status"
      aria-label={t('agents.artifactContent.loading')}
      className="flex flex-1 flex-col gap-3 px-4 pt-3"
    >
      <div className="h-4 w-2/5 animate-pulse rounded bg-muted" />
      <div className="h-4 w-full animate-pulse rounded bg-muted" />
      <div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
    </div>
  );
}

function Scrolled({ children }: { children: ReactNode }) {
  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="min-h-full px-4 pt-2 pb-4"
    >
      {children}
    </ScrollArea>
  );
}

function ArtifactText({
  teamId,
  artifactId,
  title,
  version,
}: ArtifactContentProps) {
  const text = useArtifactText({ teamId, artifactId, version: version.number });

  return (
    <Content loaded={text} title={title}>
      {(body) => (
        <Scrolled>
          {version.format === 'markdown' ? (
            <MarkdownEditor
              readOnly
              initialValue={body}
              placeholder=""
              ariaLabel={title}
              className="border-none bg-transparent p-0"
            />
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-foreground text-xs leading-5">
              {body}
            </pre>
          )}
        </Scrolled>
      )}
    </Content>
  );
}

function ArtifactFrame({
  teamId,
  artifactId,
  title,
  version,
}: ArtifactContentProps) {
  const address = useArtifactAddress({
    teamId,
    artifactId,
    version: version.number,
  });

  return (
    <Content loaded={address} title={title}>
      {(url) =>
        version.format === 'image' ? (
          <Scrolled>
            <img src={url} alt={title} className="mx-auto max-w-full" />
          </Scrolled>
        ) : (
          // Never `allow-same-origin`: the page would act as its reader.
          <iframe
            src={url}
            title={title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
        )
      }
    </Content>
  );
}

function ArtifactDownload({
  teamId,
  artifactId,
  version,
}: ArtifactContentProps) {
  const download = useDownloadArtifact();

  return (
    <Notice>
      <EmptyState
        icon={File}
        title={version.fileName}
        action={
          <Button
            variant="outline"
            disabled={download.isPending}
            onClick={() =>
              download.mutate({ teamId, artifactId, version: version.number })
            }
          >
            {t('agents.artifactPane.download')}
          </Button>
        }
      >
        {t('agents.artifactContent.noPreview')}
      </EmptyState>
    </Notice>
  );
}

/** What one version holds, shown without letting it act as its reader. */
export function ArtifactContent(props: ArtifactContentProps) {
  const { version } = props;

  if (!canShow(version)) {
    return <ArtifactDownload {...props} />;
  }

  return version.format === 'page' || version.format === 'image' ? (
    <ArtifactFrame {...props} />
  ) : (
    <ArtifactText {...props} />
  );
}
