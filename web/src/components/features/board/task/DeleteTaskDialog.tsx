import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { t } from '@/lib/i18n';

type DeleteTaskDialogProps = {
  title: string;
  // Whether deleting it also stops an agent.
  running: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
};

export function DeleteTaskDialog({
  title,
  running,
  open,
  onOpenChange,
  onDelete,
}: DeleteTaskDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('board.taskActions.deleteTitle', { title })}
          </DialogTitle>
          <DialogDescription>
            {running
              ? t('board.taskActions.deleteDescriptionRunning')
              : t('board.taskActions.deleteDescription')}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="sm:justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('board.taskActions.keep')}
          </Button>
          <Button variant="destructive" onClick={onDelete}>
            {running
              ? t('board.taskActions.stopRunAndDelete')
              : t('board.taskActions.deleteTask')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
