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
import { isAdmin, type Role } from '@/lib/role';

const CLOSING_MS = 150;

// Only an admin or an owner creates tokens and trusts, or invites.
const withWhatKeepsWorking = (role: Role, description: string): string =>
  isAdmin(role)
    ? `${description} ${t('members.memberConfirmDialog.whatKeepsWorking')}`
    : description;

const WORDING: Record<
  MemberChange,
  {
    title: (name: string) => string;
    description: (role: Role) => string;
    confirm: string;
    busy: string;
    destructive: boolean;
  }
> = {
  unsuspend: {
    title: (name) => t('members.memberConfirmDialog.unsuspendName', { name }),
    description: () => t('members.memberConfirmDialog.theyGetBackTheirRole'),
    confirm: t('members.memberConfirmDialog.unsuspend'),
    busy: t('members.memberConfirmDialog.unsuspending'),
    destructive: false,
  },
  leave: {
    title: () => t('members.memberConfirmDialog.leaveThisWorkspace'),
    description: (role) =>
      withWhatKeepsWorking(
        role,
        role === 'owner'
          ? t('members.memberConfirmDialog.youLoseAccessAsOwner')
          : t('members.memberConfirmDialog.youLoseAccessAtOnce'),
      ),
    confirm: t('members.memberConfirmDialog.leaveWorkspace'),
    busy: t('members.memberConfirmDialog.leaving'),
    destructive: true,
  },
  'lower-own-role': {
    title: () => t('members.memberConfirmDialog.makeYourselfAMember'),
    description: (role) =>
      withWhatKeepsWorking(
        role,
        role === 'owner'
          ? t('members.memberConfirmDialog.youStopBeingAnOwner')
          : t('members.memberConfirmDialog.youStopBeingAnAdmin'),
      ),
    confirm: t('members.memberConfirmDialog.changeRole'),
    busy: t('members.memberConfirmDialog.changingTheRole'),
    destructive: true,
  },
};

type MemberConfirmDialogProps = {
  change: MemberChange | null;
  name: string;
  role: Role;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
};

export function MemberConfirmDialog({
  change,
  name,
  role,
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
          <DialogDescription>{wording?.description(role)}</DialogDescription>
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
