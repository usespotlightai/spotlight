import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type CouldNotLoadProps = {
  what: string;
  retrying: boolean;
  onRetry: () => void;
  onStartOver?: () => void;
  className?: string;
};

export function CouldNotLoad({
  what,
  retrying,
  onRetry,
  onStartOver,
  className,
}: CouldNotLoadProps) {
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center gap-2', className)}
    >
      <p className="text-muted-foreground text-sm">
        {what} could not be loaded.
      </p>

      <Button
        type="button"
        variant="outline"
        onClick={onRetry}
        disabled={retrying}
      >
        Try again
      </Button>

      {onStartOver && (
        <Button type="button" variant="ghost" size="sm" onClick={onStartOver}>
          Clear saved data and reload
        </Button>
      )}
    </div>
  );
}
