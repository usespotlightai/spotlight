import { Download, File, Link2, Maximize2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useHref, useLocation } from 'react-router';

import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import {
  type ArtifactChange,
  ArtifactConfirmDialog,
} from '@/components/features/agents/ArtifactConfirmDialog';
import { ArtifactContent } from '@/components/features/agents/ArtifactContent';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { IconAction } from '@/components/shared/IconAction';
import { MenuPicker } from '@/components/shared/MenuPicker';
import { Notice } from '@/components/shared/Notice';
import { RowActions } from '@/components/shared/RowActions';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useDownloadArtifact } from '@/hooks/api/useArtifactContent';
import { useArtifact } from '@/hooks/api/useArtifacts';
import { useDeleteArtifact } from '@/hooks/api/useDeleteArtifact';
import { useShareArtifact } from '@/hooks/api/useShareArtifact';
import type { ArtifactResponseDto } from '@/lib/api';
import { canShow, versionOf } from '@/lib/artifact';
import { copyLink } from '@/lib/copy-link';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';

type ArtifactPaneProps = {
  teamId: string;
  artifactId: string;
  // What is already known of it, shown until it is read.
  known?: ArtifactResponseDto;
  backTo: string | null;
  onLeave: () => void;
};

type ArtifactProps = {
  teamId: string;
  artifact: ArtifactResponseDto;
  backTo: string | null;
  onLeave: () => void;
};

function Artifact({ teamId, artifact, backTo, onLeave }: ArtifactProps) {
  const href = useHref(useLocation());
  const [chosen, setChosen] = useState<number | null>(null);
  const [change, setChange] = useState<ArtifactChange | null>(null);
  const [full, setFull] = useState(false);
  const download = useDownloadArtifact();
  const share = useShareArtifact();
  const remove = useDeleteArtifact();
  const { id: artifactId, title } = artifact;
  const [latest] = artifact.versions;
  const shown = versionOf(artifact, chosen);
  const options = artifact.versions.map((each) => ({
    id: String(each.number),
    label:
      each === latest
        ? t('agents.artifactPane.latest', { version: each.number })
        : t('agents.artifactCard.version', { version: each.number }),
    hint: since(each.publishedAt),
  }));
  const content = (
    <ArtifactContent
      key={shown.number}
      teamId={teamId}
      artifactId={artifactId}
      title={title}
      version={shown}
    />
  );
  const confirm = () => {
    if (change === 'share') {
      share.mutate(
        { teamId, artifactId },
        { onSuccess: () => setChange(null) },
      );
    } else {
      remove.mutate({ teamId, artifactId }, { onSuccess: onLeave });
    }
  };

  return (
    <>
      <AgentPanelHeader
        title={title}
        actions={
          <>
            <MenuPicker
              label={t('agents.artifactPane.version')}
              value={String(shown.number)}
              options={options}
              selected={{
                id: String(shown.number),
                label: t('agents.artifactCard.version', {
                  version: shown.number,
                }),
              }}
              onChange={(id) => setChosen(Number(id))}
            />
            {artifact.sharedWithTeam ? (
              <IconAction
                label={t('agents.artifactPane.copyLink')}
                onClick={() =>
                  void copyLink(new URL(href, window.location.origin).href)
                }
              >
                <Link2 />
              </IconAction>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setChange('share')}
              >
                {t('agents.artifactPane.share')}
              </Button>
            )}
            <RowActions
              label={t('agents.artifactPane.more')}
              actions={[
                ...(canShow(shown)
                  ? [
                      {
                        label: t('agents.artifactPane.fullScreen'),
                        icon: Maximize2,
                        onSelect: () => setFull(true),
                      },
                    ]
                  : []),
                {
                  label: t('agents.artifactPane.download'),
                  icon: Download,
                  onSelect: () =>
                    download.mutate({
                      teamId,
                      artifactId,
                      version: shown.number,
                    }),
                },
                {
                  label: t('agents.artifactPane.delete'),
                  icon: Trash2,
                  onSelect: () => setChange('delete'),
                },
              ]}
            />
          </>
        }
        backTo={backTo}
        onLeave={onLeave}
      />

      {content}

      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent className="flex h-[calc(100dvh-2rem)] flex-col gap-2 overflow-hidden p-0 sm:max-w-[calc(100%-2rem)]">
          <DialogTitle className="truncate px-4 pt-3 text-sm">
            {title}
          </DialogTitle>
          {content}
        </DialogContent>
      </Dialog>

      <ArtifactConfirmDialog
        change={change}
        title={title}
        pending={share.isPending || remove.isPending}
        onConfirm={confirm}
        onClose={() => setChange(null)}
      />
    </>
  );
}

/** An artifact in the panel of its agent's page. */
export function ArtifactPane({
  teamId,
  artifactId,
  known,
  backTo,
  onLeave,
}: ArtifactPaneProps) {
  const artifact = useArtifact(teamId, artifactId, known);

  if (artifact.data) {
    return (
      <Artifact
        teamId={teamId}
        artifact={artifact.data}
        backTo={backTo}
        onLeave={onLeave}
      />
    );
  }

  return (
    <>
      <AgentPanelHeader
        title={t('agents.artifactPane.title')}
        backTo={backTo}
        onLeave={onLeave}
      />
      <Notice>
        {artifact.data === null && (
          <EmptyState icon={File} title={t('agents.artifactPane.notFound')}>
            {t('agents.artifactPane.notFoundDescription')}
          </EmptyState>
        )}
        {artifact.isError && (
          <CouldNotLoad
            what={t('agents.artifactPane.loadErrorSubject')}
            retrying={artifact.isFetching}
            onRetry={() => void artifact.refetch()}
          />
        )}
      </Notice>
    </>
  );
}
