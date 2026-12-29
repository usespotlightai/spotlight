import { ClosedTaskComposer } from '@/components/features/runs/ClosedTaskComposer';
import { FixedAgent } from '@/components/features/stations/FixedAgent';
import { FixedRepositories } from '@/components/features/stations/FixedRepositories';
import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { useSendMessage } from '@/hooks/api/useSendMessage';
import { useStopRun } from '@/hooks/api/useStopRun';
import { useTaskStation } from '@/hooks/api/useTaskStation';
import { useChatDraft } from '@/hooks/useChatDraft';
import { useMentions } from '@/hooks/useMentions';
import { useOnTeam } from '@/hooks/useOnTeam';
import { t } from '@/lib/i18n';
import { mentionsAny } from '@/lib/mention';
import {
  LINE_SETS_REPOSITORIES,
  waitingForReply,
  waitingToAsk,
} from '@/lib/run';

type WaitingComposerProps = {
  slug: string;
  teamId: string;
  runId: string;
  shownRunId: string;
  taskId: string | undefined;
  station: string;
  label: string;
  stoppable: boolean;
  onSent?: () => void;
};

/** A task waits for the reply of somebody else. The others on its team can still ask an agent about it. */
export function WaitingComposer({
  slug,
  teamId,
  runId,
  shownRunId,
  taskId,
  station,
  label,
  stoppable,
  onSent,
}: WaitingComposerProps) {
  const { line, station: current, task } = useTaskStation(teamId, taskId);
  const mentions = useMentions({ slug, teamId });
  const send = useSendMessage();
  const stop = useStopRun();
  const onTeam = useOnTeam(teamId);
  const draft = useChatDraft(slug, `waiting:${runId}`, '');
  const because = waitingForReply(task?.assignee?.name);

  if (!onTeam || mentions.length === 0) {
    return (
      <ClosedTaskComposer
        slug={slug}
        teamId={teamId}
        taskId={taskId}
        station={station}
        label={label}
        placeholder={because}
        because={because}
        stopRunId={stoppable ? runId : null}
      />
    );
  }

  return (
    <ChatInput
      slug={slug}
      label={label}
      placeholder={waitingToAsk(task?.assignee?.name)}
      pending={send.isPending}
      running={stoppable}
      onStop={() => stop.mutate({ teamId, runId })}
      heldBecause={(written) =>
        mentionsAny(written, mentions)
          ? null
          : t('runs.waitingComposer.tagFirst')
      }
      draft={draft}
      mentions={mentions}
      settings={<FixedAgent agent={current} />}
      below={
        <FixedRepositories
          slug={slug}
          repositories={(line?.repositories ?? []).map((each) => each.fullName)}
          because={LINE_SETS_REPOSITORIES}
        />
      }
      onSend={({ body, attachments, files }, restore) => {
        send.mutate(
          { teamId, runId, shownRunId, taskId, body, attachments, files },
          { onError: restore },
        );
        onSent?.();
      }}
    />
  );
}
