import { dayOf } from '@/lib/team-agent';

// Above an entry that shows its own time.
export function DayMarker({ at }: { at: string }) {
  return (
    <time
      dateTime={at}
      className="block text-center text-muted-foreground text-xs"
    >
      {dayOf(at)}
    </time>
  );
}
