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
import { useDelayedValue } from '@/hooks/useDelayedValue';
import { t } from '@/lib/i18n';

const CLOSING_MS = 150;

type StoppingMove = {
  readonly title: string;
  readonly station: string;
};

type StopRunDialogProps = {
  move: StoppingMove | null;
  onConfirm: () => void;
  onClose: () => void;
};

export function StopRunDialog({
  move,
  onConfirm,
  onClose,
}: StopRunDialogProps) {
  const shown = useDelayedValue(move, CLOSING_MS);

  return (
    <Dialog open={move !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('board.stopRunDialog.moveTitleToStation', {
              title: shown?.title ?? '',
              station: shown?.station ?? '',
            })}
          </DialogTitle>
          <DialogDescription>
            {t('board.stopRunDialog.anAgentIsWorkingOn')}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="sm:justify-end">
          <DialogClose render={<Button variant="outline" />}>
            {t('board.stopRunDialog.keepItRunning')}
          </DialogClose>
          <Button variant="destructive" disabled={!move} onClick={onConfirm}>
            {t('board.stopRunDialog.stopRunAndMove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
