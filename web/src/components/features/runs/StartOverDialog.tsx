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
          <DialogTitle>Start the run over at {station}?</DialogTitle>
          <DialogDescription>
            Spotlight stops the current run and closes its open question. A
            fresh run starts at {station} in a new sandbox, with the line’s
            current image, setup and prompt. It keeps the files as the earlier
            run last saved them, but not its conversation with the agent.
            Anything else in the old sandbox, such as installed tools or running
            processes, is lost.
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
