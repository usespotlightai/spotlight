import { useRef } from 'react';

import { AgentNoteTag } from '@/components/features/inbox/conversation/AgentNoteTag';
import { CorrectAnswer } from '@/components/features/inbox/conversation/CorrectAnswer';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useInAppLinks } from '@/hooks/useInAppLinks';
import { t } from '@/lib/i18n';
import { ARRIVING, type Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type AgentNoteProps = {
  note: Note & { readonly agent: NonNullable<Note['agent']> };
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
  const written = useRef<HTMLDivElement>(null);
  useInAppLinks(written);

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

      <div ref={written}>
        <MarkdownEditor
          readOnly
          keepLineBreaks
          initialValue={note.body}
          placeholder={''}
          ariaLabel={t('inbox.agentNote.bodyLabel', { name: note.agent.name })}
          className="border-none bg-transparent p-0"
        />
      </div>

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
