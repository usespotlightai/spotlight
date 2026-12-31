import { AgentNoteTag } from '@/components/features/inbox/conversation/AgentNoteTag';
import { AgentWords } from '@/components/features/inbox/conversation/AgentWords';
import { CorrectAnswer } from '@/components/features/inbox/conversation/CorrectAnswer';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import type { AgentNote as AgentNoteWords } from '@/lib/agent-note';
import { ARRIVING } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type AgentNoteProps = {
  note: AgentNoteWords;
  teamId: string | undefined;
  /** The task of a note that people can correct: the last answer of an agent. */
  correctableOn?: string;
  arrived?: boolean;
  className?: string;
};

export function AgentNote({
  note,
  teamId,
  correctableOn,
  arrived = false,
  className,
}: AgentNoteProps) {
  return (
    <li
      data-note={note.position}
      className={cn('flex flex-col gap-1.5', arrived && ARRIVING, className)}
    >
      <AgentNoteTag
        agent={note.agent}
        answered={note.kind === 'answered' ? note.station : undefined}
        teamId={teamId}
      />

      <AgentWords note={note} />

      <AttachmentTiles attachments={note.attachments} />

      {nonEmpty(correctableOn) && nonEmpty(teamId) && (
        <CorrectAnswer
          teamId={teamId}
          taskId={correctableOn}
          name={note.agent.name}
        />
      )}
    </li>
  );
}
