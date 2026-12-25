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
import type { MemberChange } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';

const CLOSING_MS = 150;

const WORDING: Record<
  MemberChange,
  {
    title: (name: string) => string;
    description: string;
    confirm: string;
    busy: string;
    destructive: boolean;
  }
> = {
  suspend: {
    title: (name) => t('members.memberConfirmDialog.suspendName', { name }),
    description: t('members.memberConfirmDialog.theyLoseAccessToThe'),
    confirm: t('members.memberConfirmDialog.suspend'),
    busy: t('members.memberConfirmDialog.suspending'),
    destructive: true,
  },
  unsuspend: {
    title: (name) => t('members.memberConfirmDialog.unsuspendName', { name }),
    description: t('members.memberConfirmDialog.theyGetBackTheirRole'),
    confirm: t('members.memberConfirmDialog.unsuspend'),
    busy: t('members.memberConfirmDialog.unsuspending'),
    destructive: false,
  },
  leave: {
    title: () => t('members.memberConfirmDialog.leaveThisWorkspace'),
    description: t('members.memberConfirmDialog.youLoseAccessAtOnce'),
    confirm: t('members.memberConfirmDialog.leaveWorkspace'),
    busy: t('members.memberConfirmDialog.leaving'),
    destructive: true,
  },
};

type MemberConfirmDialogProps = {
  change: MemberChange | null;
  name: string;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
};

export function MemberConfirmDialog({
  change,
  name,
  pending,
  error,
  onConfirm,
  onClose,
}: MemberConfirmDialogProps) {
  const shown = useDelayedValue(change, CLOSING_MS);
  const wording = shown ? WORDING[shown] : null;

  return (
    <Dialog open={change !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{wording?.title(name)}</DialogTitle>
          <DialogDescription>{wording?.description}</DialogDescription>
        </DialogHeader>

        {nonEmpty(error) && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t('members.memberConfirmDialog.cancel')}
          </DialogClose>
          <Button
            variant={wording?.destructive ? 'destructive' : 'default'}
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
