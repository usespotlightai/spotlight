import { AgentThreadLink } from '@/components/features/inbox/conversation/AgentThreadLink';
import { CloseTaskSuggestion } from '@/components/features/inbox/conversation/CloseTaskSuggestion';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useInboxItem } from '@/hooks/api/useInbox';
import { useClosableTask } from '@/hooks/useClosableTask';
import { t } from '@/lib/i18n';
import { suggestsClosing } from '@/lib/inbox-item';
import { nonEmpty } from '@/lib/non-empty';

type ReviewNoteProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  conversationId: string;
};

// The note a run left for the person, and the suggestion that comes with it,
// as the inbox shows them.
export function ReviewNote({
  slug,
  teamId,
  taskId,
  runId,
  conversationId,
}: ReviewNoteProps) {
  const { data: item } = useInboxItem(slug, conversationId);
  const closable = useClosableTask(teamId, taskId);
  const note = item?.notes.findLast(
    (each) => each.runId === runId && each.voice === 'station',
  );

  if (!item || !note || !nonEmpty(note.body)) {
    return null;
  }

  return (
    <li className="flex flex-col gap-3 px-2 pt-1 pb-3">
      <MarkdownEditor
        key={note.position}
        readOnly
        keepLineBreaks
        initialValue={note.body}
        placeholder=""
        ariaLabel={t('runs.reviewNote.bodyLabel', {
          station: note.station,
        })}
        className="border-none bg-transparent p-0"
      />

      {note.agentThread && (
        <AgentThreadLink thread={note.agentThread} teamId={teamId} />
      )}

      {suggestsClosing(item) && item.notes.at(-1) === note && closable && (
        <CloseTaskSuggestion
          slug={slug}
          teamId={teamId}
          station={note.station}
          closable={closable}
        />
      )}
    </li>
  );
}
