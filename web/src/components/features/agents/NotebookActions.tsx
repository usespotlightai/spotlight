import { Pencil, RotateCcw } from 'lucide-react';

import { IconAction } from '@/components/shared/IconAction';
import { MenuPicker } from '@/components/shared/MenuPicker';
import { Button } from '@/components/ui/button';
import { useMembers } from '@/hooks/api/useMembers';
import { useNotebookRevisions } from '@/hooks/api/useNotebook';
import { useReviseNotebook } from '@/hooks/api/useReviseNotebook';
import { t } from '@/lib/i18n';
import { writtenBy } from '@/lib/notebook';
import type { TeamAgent } from '@/lib/team-agent';

type NotebookActionsProps = {
  teamId: string;
  agent: TeamAgent;
  latest: number;
  // The earlier version that is open, if any.
  old: number | null;
  // Null for the latest one.
  onChoose: (revision: number | null) => void;
  onEdit: () => void;
};

export function NotebookActions({
  teamId,
  agent,
  latest,
  old,
  onChoose,
  onEdit,
}: NotebookActionsProps) {
  const { data: revisions = [] } = useNotebookRevisions(agent.id);
  const { data: people = [] } = useMembers(teamId);
  const revise = useReviseNotebook();
  const nameOf = (revision: number) =>
    revision === latest
      ? t('agents.notebook.latest', { version: revision })
      : t('agents.notebook.revision', { version: revision });

  return (
    <>
      {revisions.length > 1 && (
        <MenuPicker
          label={t('agents.notebook.version')}
          value={String(old ?? latest)}
          options={revisions.map((revision) => ({
            id: String(revision.revision),
            label: nameOf(revision.revision),
            hint: writtenBy(revision, agent.name, people),
          }))}
          selected={{
            id: String(old ?? latest),
            label: t('agents.notebook.revision', {
              version: old ?? latest,
            }),
          }}
          onChange={(id) => onChoose(Number(id))}
        />
      )}
      {old === null ? (
        <IconAction label={t('agents.notebook.edit')} onClick={onEdit}>
          <Pencil />
        </IconAction>
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={revise.isPending}
          onClick={() =>
            revise.mutate(
              { agentId: agent.id, base: latest, restore: old },
              { onSuccess: () => onChoose(null) },
            )
          }
        >
          <RotateCcw aria-hidden />
          {revise.isPending
            ? t('agents.notebook.restoring')
            : t('agents.notebook.restore')}
        </Button>
      )}
    </>
  );
}
