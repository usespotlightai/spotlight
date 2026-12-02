import { Button } from '@/components/ui/button';
import { useStillTrying } from '@/hooks/useStillTrying';

// Said over the page while it waits on a server it can't reach. The words
// match the outage screen of the shell (QA R5-37, R6-32).
export function StillTrying() {
  const { shown, retry } = useStillTrying();

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
    >
      {shown && (
        <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-border bg-popover py-1.5 pr-1.5 pl-4 text-popover-foreground text-sm shadow-md">
          <span>Spotlight can’t reach its server. Still trying…</span>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Try now
          </Button>
        </div>
      )}
    </div>
  );
}
