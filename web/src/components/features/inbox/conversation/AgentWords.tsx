import { useRef } from 'react';

import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useInAppLinks } from '@/hooks/useInAppLinks';
import type { AgentNote } from '@/lib/agent-note';
import { t } from '@/lib/i18n';

type AgentWordsProps = {
  note: AgentNote;
};

export function AgentWords({ note }: AgentWordsProps) {
  const written = useRef<HTMLDivElement>(null);
  useInAppLinks(written);

  return (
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
  );
}
