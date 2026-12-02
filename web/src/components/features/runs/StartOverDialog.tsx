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
          <DialogTitle>Start over at {station}?</DialogTitle>
          <DialogDescription>
            A new run starts at {station} with the line’s current configuration.
            It keeps the files, but not the conversation, installed tools or
            running processes.
          </DialogDescription>
        </DialogHeader>

        {start.isError && (
          <p role="alert" className="text-destructive text-sm">
            {messageOf(start.error, 'Sorry, Spotlight could not start over.')}
          </p>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            Keep the run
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
            {start.isPending ? 'Starting over…' : 'Start over'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
