import { FixedAgent } from '@/components/features/stations/FixedAgent';
import { FixedRepositories } from '@/components/features/stations/FixedRepositories';
import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { useAnswerInboxItem } from '@/hooks/api/useAnswerInboxItem';
import { useStopRun } from '@/hooks/api/useStopRun';
import { useTaskStation } from '@/hooks/api/useTaskStation';
import { useMentions } from '@/hooks/useMentions';
import { useSharedDraft } from '@/hooks/useSharedDraft';
import { t } from '@/lib/i18n';
import { answerPlaceholder } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { LINE_SETS_REPOSITORIES } from '@/lib/run';

type InboxComposerProps = {
  slug: string;
  itemId: string;
  taskId: string;
  station: string;
  teamId: string;
  runId: string | null;
  stoppable: boolean;
  lastSeen?: number;
};

export function InboxComposer({
  slug,
  itemId,
  taskId,
  station,
  teamId,
  runId,
  stoppable,
  lastSeen,
}: InboxComposerProps) {
  const answer = useAnswerInboxItem();
  const stop = useStopRun();
  const { line, station: currentStation } = useTaskStation(teamId, taskId);
  const shared = useSharedDraft(taskId);
  const mentions = useMentions({ slug, teamId });

  return (
    <ChatInput
      slug={slug}
      label={t('inbox.inboxComposer.label', { station })}
      placeholder={answerPlaceholder(station, line?.stations)}
      pending={answer.isPending}
      running={stoppable}
      shared={shared}
      focusOnReply
      mentions={mentions}
      settings={<FixedAgent agent={currentStation} />}
      below={
        <FixedRepositories
          slug={slug}
          repositories={(line?.repositories ?? []).map((each) => each.fullName)}
          because={LINE_SETS_REPOSITORIES}
        />
      }
      onStop={
        nonEmpty(runId) ? () => stop.mutate({ teamId, runId }) : undefined
      }
      onSend={(
        { body, attachments, files, coAuthors, draftGeneration },
        restore,
      ) =>
        answer.mutate(
          {
            slug,
            itemId,
            taskId,
            body,
            attachments,
            files,
            coAuthors,
            draftGeneration,
            after: lastSeen,
          },
          { onError: restore },
        )
      }
    />
  );
}
