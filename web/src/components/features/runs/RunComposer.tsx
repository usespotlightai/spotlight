import { FixedAgent } from '@/components/features/stations/FixedAgent';
import { FixedRepositories } from '@/components/features/stations/FixedRepositories';
import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { useSendMessage, useSendTaskMessage } from '@/hooks/api/useSendMessage';
import { useStopRun } from '@/hooks/api/useStopRun';
import { useTaskStation } from '@/hooks/api/useTaskStation';
import { useMentions } from '@/hooks/useMentions';
import { useSharedDraft } from '@/hooks/useSharedDraft';
import { t } from '@/lib/i18n';
import {
  LINE_SETS_REPOSITORIES,
  WRITE_A_MESSAGE,
  type YourMessage,
} from '@/lib/run';

// A task whose agent did not start has no run to message at its station.
type Target =
  | { toTask?: undefined; taskId: string | undefined }
  | { toTask: { stationId: string }; taskId: string };

type RunComposerProps = Target & {
  runId: string;
  shownRunId?: string;
  slug: string;
  teamId: string;
  station: string;
  stoppable: boolean;
  yourMessage: YourMessage;
  /** Why what is written cannot be sent yet. */
  heldBecause?: (written: string) => string | null;
  onSent?: (body: string) => void;
};

type Mode = 'answering' | 'driving' | 'holds' | 'restarts' | 'kept' | 'message';

const MODES: Partial<Record<YourMessage, Mode>> = {
  answer: 'answering',
  drives: 'driving',
  holds: 'holds',
  reopens: 'restarts',
  'waits-for-chat': 'kept',
};

const labelFor = (mode: Mode, station: string): string => {
  if (mode === 'answering') {
    return t('runs.runComposer.label.answering', { station });
  }
  if (mode === 'restarts') {
    return t('runs.runComposer.label.restarts', { station });
  }
  return t('runs.runComposer.label.message', { station });
};

const PLACEHOLDERS: Record<Mode, string> = {
  answering: t('runs.runComposer.placeholder.answering'),
  driving: t('runs.runComposer.placeholder.driving'),
  holds: t('runs.runComposer.placeholder.holds'),
  restarts: t('runs.runComposer.placeholder.restarts'),
  kept: t('runs.runComposer.placeholder.kept'),
  message: WRITE_A_MESSAGE,
};

const placeholderFor = (mode: Mode, stoppable: boolean): string =>
  mode === 'holds' && stoppable
    ? t('runs.runComposer.placeholder.holdsAndStops')
    : PLACEHOLDERS[mode];

export function RunComposer({
  slug,
  teamId,
  runId,
  shownRunId,
  station,
  stoppable,
  yourMessage,
  heldBecause,
  onSent,
  ...target
}: RunComposerProps) {
  const { taskId } = target;
  const send = useSendMessage();
  const sendToTask = useSendTaskMessage();
  const stop = useStopRun();
  const {
    line,
    station: currentStation,
    task,
  } = useTaskStation(teamId, taskId);
  const answering = yourMessage === 'answer';
  const mode =
    answering && task?.hold ? 'driving' : (MODES[yourMessage] ?? 'message');
  const shared = useSharedDraft(taskId);
  const mentions = useMentions({ slug, teamId });

  return (
    <ChatInput
      slug={slug}
      label={labelFor(mode, station)}
      placeholder={placeholderFor(mode, stoppable)}
      pending={send.isPending || sendToTask.isPending}
      heldBecause={heldBecause}
      running={stoppable}
      shared={shared}
      mentions={mentions}
      settings={<FixedAgent agent={currentStation} />}
      below={
        <FixedRepositories
          slug={slug}
          repositories={(line?.repositories ?? []).map((each) => each.fullName)}
          because={LINE_SETS_REPOSITORIES}
        />
      }
      onStop={target.toTask ? undefined : () => stop.mutate({ teamId, runId })}
      onSend={(
        { body, attachments, files, coAuthors, draftGeneration },
        restore,
      ) => {
        const message = {
          teamId,
          runId,
          shownRunId,
          taskId,
          body,
          attachments,
          files,
          coAuthors,
          draftGeneration,
          answers: answering,
        };

        if (target.toTask) {
          sendToTask.mutate(
            {
              ...message,
              taskId: target.taskId,
              stationId: target.toTask.stationId,
            },
            { onError: restore, onSuccess: () => onSent?.(body) },
          );
          return;
        }

        send.mutate(
          {
            ...message,
            startsWork: mode !== 'message' && mode !== 'kept',
            stopsWork: mode === 'holds',
          },
          { onError: restore },
        );
        onSent?.(body);
      }}
    />
  );
}
