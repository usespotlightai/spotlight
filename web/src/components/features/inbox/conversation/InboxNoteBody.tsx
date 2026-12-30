import { useRef } from 'react';

import { ApprovalCard } from '@/components/features/inbox/conversation/approval/ApprovalCard';
import type { Deciding } from '@/components/features/inbox/conversation/Conversation';
import { approvalDecisionId } from '@/components/features/inbox/conversation/noteDecisions';
import { SetupSteps } from '@/components/features/onboarding/SetupSteps';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useInAppLinks } from '@/hooks/useInAppLinks';
import { t } from '@/lib/i18n';
import type { ConversationItem, Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

type InboxNoteBodyProps = {
  note: Note;
  teamId: string | undefined;
  about: ConversationItem['about'];
  resolved: ConversationItem['resolved'];
  deciding: Deciding | undefined;
  outdated: boolean;
  viewerId: string | null;
};

/** What a note says: an approval to decide on, the steps of a setup, or its text. */
export function InboxNoteBody({
  note,
  teamId,
  about,
  resolved,
  deciding,
  outdated,
  viewerId,
}: InboxNoteBodyProps) {
  const written = useRef<HTMLDivElement>(null);
  useInAppLinks(written);
  const { approval } = note;

  if (approval) {
    return (
      <div className="mt-1.5">
        <Dockable id={approvalDecisionId(note)}>
          <ApprovalCard
            approval={approval}
            viewerId={viewerId}
            pending={deciding?.pending ?? false}
            outdated={outdated}
            onDecide={
              deciding
                ? (answer) =>
                    deciding.onDecide({ ...answer, ask: note.position })
                : undefined
            }
          />
        </Dockable>
      </div>
    );
  }

  if (note.form === 'setup' && nonEmpty(teamId)) {
    return (
      <SetupSteps
        teamId={teamId}
        body={note.body}
        about={about}
        resolved={Boolean(resolved)}
      />
    );
  }

  return (
    <div ref={written}>
      <MarkdownEditor
        readOnly
        keepLineBreaks
        initialValue={note.body}
        placeholder={''}
        ariaLabel={t('inbox.inboxNote.bodyLabel', {
          station: note.station,
        })}
        className="border-none bg-transparent p-0"
      />
    </div>
  );
}
