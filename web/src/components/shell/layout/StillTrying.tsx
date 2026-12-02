import { Button } from '@/components/ui/button';
import { useStillTrying } from '@/hooks/useStillTrying';

export function StillTrying() {
  const { shown, retry } = useStillTrying();

  return (
    <div role="status" className="contents">
      {shown && (
        <div
          data-slot="still-trying"
          className="-translate-x-1/2 absolute bottom-4 left-1/2 z-20 flex w-max max-w-[calc(100%-2rem)] animate-in items-center gap-1 rounded-full border-[0.5px] border-border bg-popover py-1.5 px-2 shadow-overlay transition-[bottom] duration-150 fade-in slide-in-from-bottom-2 ease-out-quad group-has-[[data-slot$=selection-bar]]/panes:bottom-18"
        >
          <span className="px-2 text-muted-foreground text-xs">
            Spotlight can’t reach its server. Still trying…
          </span>
          <Button type="button" variant="outline" onClick={retry}>
            Try now
          </Button>
        </div>
      )}
    </div>
  );
}
