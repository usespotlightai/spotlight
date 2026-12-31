import { AgentView } from '@/components/features/inbox/conversation/AgentView';
import { ApprovalCard } from '@/components/features/inbox/conversation/approval/ApprovalCard';
import { ConnectionCard } from '@/components/features/inbox/conversation/connection/ConnectionCard';
import type { Deciding } from '@/components/features/inbox/conversation/Conversation';
import { agentViewOn } from '@/lib/agent-note';
import { titleOf } from '@/lib/approval';
import type { DockedDecision } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
import type { Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

export const approvalDecisionId = (note: Note): string =>
  `approval:${note.position}`;

export const connectionDecisionId = (note: Note): string =>
  `connection:${note.position}`;

type NoteDecisionsOptions = {
  teamId: string | undefined;
  viewer: string | null;
  deciding: Deciding | undefined;
  asking: number | null;
};

export const noteDecisions = (
  notes: readonly Note[],
  { teamId, viewer, deciding, asking }: NoteDecisionsOptions,
): DockedDecision[] =>
  notes.flatMap((note): DockedDecision[] => {
    const { approval, connection } = note;
    const view = agentViewOn(notes, note.position);
    const underIt = view && <AgentView note={view} teamId={teamId} />;

    if (note.position !== asking) {
      return [];
    }

    if (approval?.status === 'pending' && deciding) {
      return [
        {
          id: approvalDecisionId(note),
          kind: t('inbox.noteDecisions.approval'),
          label: nonEmpty(approval.intent) ? titleOf(approval) : approval.name,
          groupId: 'approvals',
          group: t('inbox.noteDecisions.approvals'),
          content: (
            <>
              <ApprovalCard
                approval={approval}
                viewerId={viewer}
                pending={deciding.pending}
                onDecide={(answer) =>
                  deciding.onDecide({ ...answer, ask: note.position })
                }
              />
              {underIt}
            </>
          ),
        },
      ];
    }

    if (connection && !connection.met) {
      return [
        {
          id: connectionDecisionId(note),
          kind: t('inbox.noteDecisions.connection'),
          label: t('inbox.noteDecisions.connectionLabel', {
            integrationName: connection.integrationName,
          }),
          groupId: 'connections',
          group: t('inbox.noteDecisions.connections'),
          content: (
            <>
              <ConnectionCard
                connection={connection}
                teamId={teamId}
                viewer={viewer}
              />
              {underIt}
            </>
          ),
        },
      ];
    }

    return [];
  });
