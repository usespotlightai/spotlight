import { Link2 } from 'lucide-react';
import { useState } from 'react';
import { useHref, useLocation } from 'react-router';

import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { IconAction } from '@/components/shared/IconAction';
import { MenuPicker } from '@/components/shared/MenuPicker';
import { ScrollArea } from '@/components/ui/scroll-area';
import { copyLink } from '@/lib/copy-link';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';
import type { AgentArtifact } from '@/lib/team-agent';

type ArtifactPaneProps = {
  artifact: AgentArtifact;
  backTo: string | null;
  onLeave: () => void;
};

export function ArtifactPane({ artifact, backTo, onLeave }: ArtifactPaneProps) {
  const href = useHref(useLocation());
  const [latest] = artifact.versions;
  const [version, setVersion] = useState(latest.version);
  const shown =
    artifact.versions.find((each) => each.version === version) ?? latest;
  const options = artifact.versions.map((each) => ({
    id: String(each.version),
    label:
      each === latest
        ? t('agents.artifactPane.latest', { version: each.version })
        : t('agents.artifactCard.version', { version: each.version }),
    hint: since(each.at),
  }));
  const selected =
    options.find((option) => option.id === String(shown.version)) ?? options[0];

  return (
    <>
      <AgentPanelHeader
        title={artifact.title}
        actions={
          <>
            <MenuPicker
              label={t('agents.artifactPane.version')}
              value={selected.id}
              options={options}
              selected={{
                ...selected,
                label: t('agents.artifactCard.version', {
                  version: shown.version,
                }),
              }}
              onChange={(id) => setVersion(Number(id))}
            />
            <IconAction
              label={t('agents.artifactPane.copyLink')}
              onClick={() =>
                void copyLink(new URL(href, window.location.origin).href)
              }
            >
              <Link2 />
            </IconAction>
          </>
        }
        backTo={backTo}
        onLeave={onLeave}
      />

      <ScrollArea
        className="min-h-0 flex-1"
        contentClassName="min-h-full px-4 pt-2 pb-4"
      >
        <MarkdownEditor
          key={shown.version}
          readOnly
          initialValue={shown.body}
          placeholder={''}
          ariaLabel={artifact.title}
          className="border-none bg-transparent p-0"
        />
      </ScrollArea>
    </>
  );
}
