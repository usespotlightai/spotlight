import { useRef } from 'react';

import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useInAppLinks } from '@/hooks/useInAppLinks';
import type { WordsToAgent as Words } from '@/lib/agent-note';
import { t } from '@/lib/i18n';

type WordsToAgentProps = {
  note: Words;
};

/** What a person wrote to a named agent on a task, instead of to the line. */
export function WordsToAgent({ note }: WordsToAgentProps) {
  const written = useRef<HTMLDivElement>(null);
  useInAppLinks(written);

  return (
    <li className="flex flex-col gap-1.5 px-2 pt-1 pb-3">
      <span className="flex items-center gap-1.5 text-xs">
        <PersonAvatar person={note.author} className="-my-1 -ml-0.5 size-5" />
        <span className="font-medium text-foreground">{note.author.name}</span>
      </span>

      <div ref={written}>
        <MarkdownEditor
          readOnly
          keepLineBreaks
          initialValue={note.body}
          placeholder={''}
          ariaLabel={t('inbox.agentNote.bodyLabel', {
            name: note.author.name,
          })}
          className="border-none bg-transparent p-0"
        />
      </div>

      <AttachmentTiles attachments={note.attachments} />
    </li>
  );
}
