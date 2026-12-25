import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useStartTaskOver } from '@/hooks/api/useStartTaskOver';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

type StartOverDialogProps = {
  teamId: string;
  taskId: string;
  station: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function StartOverDialog({
  teamId,
  taskId,
  station,
  open,
  onOpenChange,
}: StartOverDialogProps) {
  const start = useStartTaskOver();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          start.reset();
        }
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('runs.startOverDialog.startOverAtStation', { station })}
          </DialogTitle>
          <DialogDescription>
            {t('runs.startOverDialog.aNewRunStartsAt', { station })}
          </DialogDescription>
        </DialogHeader>

        {start.isError && (
          <p role="alert" className="text-destructive text-sm">
            {messageOf(
              start.error,
              t('runs.startOverDialog.sorrySpotlightCouldNotStart'),
            )}
          </p>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t('runs.startOverDialog.keepTheRun')}
          </DialogClose>
          <Button
            disabled={start.isPending}
            onClick={() =>
              start.mutate(
                { teamId, taskId },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            {start.isPending
              ? t('runs.startOverDialog.startingOver')
              : t('runs.startOverDialog.startOver')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
