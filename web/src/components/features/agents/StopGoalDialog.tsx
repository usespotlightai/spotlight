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
import { t } from '@/lib/i18n';

type StopGoalDialogProps = {
  open: boolean;
  // The agent that owns the goal.
  name: string;
  pending: boolean;
  onStop: () => void;
  onClose: () => void;
};

export function StopGoalDialog({
  open,
  name,
  pending,
  onStop,
  onClose,
}: StopGoalDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('agents.stopGoalDialog.title')}</DialogTitle>
          <DialogDescription>
            {t('agents.stopGoalDialog.description', { name })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t('common.action.cancel')}
          </DialogClose>
          <Button variant="destructive" disabled={pending} onClick={onStop}>
            {t('agents.stopGoalDialog.stop')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
