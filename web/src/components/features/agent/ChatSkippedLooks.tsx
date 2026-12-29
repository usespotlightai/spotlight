import { useState } from 'react';

import { Collapsible } from '@/components/shared/Collapsible';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import type { ChatSkippedLook } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { taskPath } from '@/lib/task';

type ChatSkippedLooksProps = {
  slug: string;
  teamId: string;
  look: ChatSkippedLook;
};

/** The completed tasks that an agent did not look at, because it could not start work. */
export function ChatSkippedLooks({
  slug,
  teamId,
  look: { because, tasks },
}: ChatSkippedLooksProps) {
  const [open, setOpen] = useState(false);
  const [first] = tasks;
  const mentioned = ({ id, title }: ChatSkippedLook['tasks'][number]) => (
    <Mention to={taskPath(slug, teamId, id)}>{title}</Mention>
  );

  return tasks.length === 1 ? (
    <Sentence>
      <Translated
        message={
          because === 'paused'
            ? 'agent.chatSkippedLooks.oncePaused'
            : 'agent.chatSkippedLooks.onceAtCeiling'
        }
        parts={{ task: mentioned(first) }}
      />
    </Sentence>
  ) : (
    <div className="flex flex-col">
      <DisclosureToggle open={open} onToggle={() => setOpen(!open)}>
        {because === 'paused'
          ? t('agent.chatSkippedLooks.manyPaused', { count: tasks.length })
          : t('agent.chatSkippedLooks.manyAtCeiling', { count: tasks.length })}
      </DisclosureToggle>

      <Collapsible open={open} appear={false} lazy>
        <ul className="flex flex-col items-start gap-1.5 pt-2 pb-1 pl-[18px] text-xs">
          {tasks.map((task) => (
            <li key={task.id} className="flex max-w-full">
              {mentioned(task)}
            </li>
          ))}
        </ul>
      </Collapsible>
    </div>
  );
}
