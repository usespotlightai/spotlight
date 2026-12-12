import { Fragment, type ReactNode } from 'react';

type MemoryCardProps = {
  slot: string;
  body: string;
  about: readonly ReactNode[];
  action?: ReactNode;
};

export function MemoryCard({ slot, body, about, action }: MemoryCardProps) {
  return (
    <li
      data-slot={slot}
      className="flex flex-col rounded-xl border border-border/70 bg-card px-4 py-3.5 shadow-[0_1px_2px_#00000005,0_6px_16px_-10px_#0000000c]"
    >
      <div className="flex flex-col gap-3">
        <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
          {body}
        </p>
        <div className="flex min-h-6 min-w-0 items-center gap-3">
          <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs leading-5">
            {about.map((each, at) => (
              // oxlint-disable-next-line react/no-array-index-key -- the details of a card have a fixed order
              <Fragment key={at}>
                {at > 0 && <span aria-hidden>·</span>}
                <span>{each}</span>
              </Fragment>
            ))}
          </p>

          {Boolean(action) && <div className="flex shrink-0">{action}</div>}
        </div>
      </div>
    </li>
  );
}
