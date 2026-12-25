import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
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
        {t('shared.couldNotLoad.whatCouldNotBeLoaded', { what })}
      </p>

      <Button
        type="button"
        variant="outline"
        onClick={onRetry}
        disabled={retrying}
      >
        {t('shared.couldNotLoad.tryAgain')}
      </Button>

      {onStartOver && (
        <Button type="button" variant="ghost" size="sm" onClick={onStartOver}>
          {t('shared.couldNotLoad.clearSavedDataAndReload')}
        </Button>
      )}
    </div>
  );
}
