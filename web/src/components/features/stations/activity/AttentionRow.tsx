import type { ReactNode } from 'react';

export const ATTENTION_ICON = 'mt-0.5 size-4 shrink-0';

type AttentionRowProps = {
  icon: ReactNode;
  title: ReactNode;
  detail: string;
  // Further lines under the detail, each its own sentence.
  notes?: readonly string[];
  // Links under the notes, such as the runs a reason rests on.
  links?: ReactNode;
  action?: ReactNode;
};

export function AttentionRow({
  icon,
  title,
  detail,
  notes = [],
  links,
  action,
}: AttentionRowProps) {
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <span className="flex min-w-0 flex-1 items-start gap-2">
        {icon}
        <span className="flex max-w-prose min-w-0 flex-col">
          <span className="text-foreground break-words">{title}</span>
          <span className="text-muted-foreground break-words">{detail}</span>
          {notes.map((note) => (
            <span key={note} className="text-muted-foreground break-words">
              {note}
            </span>
          ))}
          {links}
        </span>
      </span>
      {action}
    </li>
  );
}
