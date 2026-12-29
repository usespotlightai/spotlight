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

export type ArtifactChange = 'share' | 'delete';

const WORDING: Record<
  ArtifactChange,
  {
    title: (title: string) => string;
    description: string;
    confirm: string;
    busy: string;
  }
> = {
  share: {
    title: (title) => t('agents.artifactConfirmDialog.share.title', { title }),
    description: t('agents.artifactConfirmDialog.share.description'),
    confirm: t('agents.artifactConfirmDialog.share.confirm'),
    busy: t('agents.artifactConfirmDialog.share.pending'),
  },
  delete: {
    title: (title) => t('agents.artifactConfirmDialog.delete.title', { title }),
    description: t('agents.artifactConfirmDialog.delete.description'),
    confirm: t('agents.artifactConfirmDialog.delete.confirm'),
    busy: t('agents.artifactConfirmDialog.delete.pending'),
  },
};

type ArtifactConfirmDialogProps = {
  change: ArtifactChange | null;
  title: string;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

export function ArtifactConfirmDialog({
  change,
  title,
  pending,
  onConfirm,
  onClose,
}: ArtifactConfirmDialogProps) {
  const shown = useDelayedValue(change, CLOSING_MS);
  const wording = shown ? WORDING[shown] : null;

  return (
    <Dialog open={change !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{wording?.title(title)}</DialogTitle>
          <DialogDescription>{wording?.description}</DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t('common.action.cancel')}
          </DialogClose>
          <Button
            variant={shown === 'delete' ? 'destructive' : 'default'}
            disabled={!change || pending}
            onClick={onConfirm}
          >
            {pending ? wording?.busy : wording?.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
