import { useState } from 'react';

import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { NotebookActions } from '@/components/features/agents/NotebookActions';
import { NotebookForm } from '@/components/features/agents/NotebookForm';
import { NotebookText } from '@/components/features/agents/NotebookText';
import { useNotebook, useNotebookRevision } from '@/hooks/api/useNotebook';
import type { NotebookResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

type AgentNotebookProps = {
  teamId: string;
  agent: TeamAgent;
  backTo: string | null;
  onLeave: () => void;
};

/** The working notes of an agent, which its team can correct. */
export function AgentNotebook({
  teamId,
  agent,
  backTo,
  onLeave,
}: AgentNotebookProps) {
  const [editing, setEditing] = useState<NotebookResponseDto | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const notebook = useNotebook(agent.id);
  const latest = notebook.data?.revision ?? 0;
  const old = chosen !== null && chosen !== latest ? chosen : null;
  const earlier = useNotebookRevision(agent.id, old);
  const shown = old === null ? notebook : earlier;

  return (
    <>
      <AgentPanelHeader
        title={t('agents.notebook.title')}
        actions={
          notebook.data &&
          editing === null && (
            <NotebookActions
              agent={agent}
              teamId={teamId}
              latest={latest}
              old={old}
              onChoose={setChosen}
              onEdit={() => setEditing(notebook.data)}
            />
          )
        }
        backTo={backTo}
        onLeave={onLeave}
      />

      {editing ? (
        <NotebookForm
          agentId={agent.id}
          name={agent.name}
          initial={editing}
          latest={latest}
          onDone={() => setEditing(null)}
        />
      ) : (
        <NotebookText agent={agent} query={shown} />
      )}
    </>
  );
}
