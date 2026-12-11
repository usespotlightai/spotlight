import { EDGE_INDENT } from '@/components/shared/nested-table/nested-rows';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { cn } from '@/lib/utils';

type MemoryLeadProps = {
  memoryKey: string;
  body: string;
  to?: string;
};

export function MemoryLead({ memoryKey, body, to }: MemoryLeadProps) {
  return (
    <div
      className={cn(
        'col-span-full flex min-w-0 flex-col gap-0.5 @4xl:col-span-1',
        EDGE_INDENT,
      )}
    >
      <p className="text-foreground text-pretty">{body}</p>
      {to === undefined ? (
        <span className="break-all text-muted-foreground text-xs">
          {memoryKey}
        </span>
      ) : (
        <TrailLink
          to={to}
          className="w-fit break-all text-muted-foreground text-xs hover:text-foreground hover:underline"
        >
          {memoryKey}
        </TrailLink>
      )}
    </div>
  );
}
