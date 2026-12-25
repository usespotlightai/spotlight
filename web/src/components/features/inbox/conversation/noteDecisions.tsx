import { ApprovalCard } from '@/components/features/inbox/conversation/approval/ApprovalCard';
import { ConnectionCard } from '@/components/features/inbox/conversation/connection/ConnectionCard';
import type { Deciding } from '@/components/features/inbox/conversation/Conversation';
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

    if (
      approval?.status === 'pending' &&
      deciding &&
      note.position === asking
    ) {
      return [
        {
          id: approvalDecisionId(note),
          kind: t('inbox.noteDecisions.approval'),
          label: nonEmpty(approval.intent) ? titleOf(approval) : approval.name,
          groupId: 'approvals',
          group: t('inbox.noteDecisions.approvals'),
          content: (
            <ApprovalCard
              approval={approval}
              viewerId={viewer}
              pending={deciding.pending}
              onDecide={(answer) =>
                deciding.onDecide({ ...answer, ask: note.position })
              }
            />
          ),
        },
      ];
    }

    if (connection && !connection.met && note.position === asking) {
      return [
        {
          id: connectionDecisionId(note),
          kind: t('inbox.noteDecisions.connection'),
          label: t('inbox.noteDecisions.connectIntegrationName', {
            integrationName: connection.integrationName,
          }),
          groupId: 'connections',
          group: t('inbox.noteDecisions.connections'),
          content: (
            <ConnectionCard
              connection={connection}
              teamId={teamId}
              viewer={viewer}
            />
          ),
        },
      ];
    }

    return [];
  });
