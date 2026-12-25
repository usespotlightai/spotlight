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
import type { MemberChange } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';

const CLOSING_MS = 150;

const KEEPS_WORKING =
  'Tokens and OIDC trusts you created keep working, and invitations you sent stop.';

const WORDING: Record<
  MemberChange,
  {
    title: (name: string) => string;
    description: string;
    /** Said to admins only: nobody else creates these. */
    forAdmins?: string;
    confirm: string;
    busy: string;
    destructive: boolean;
  }
> = {
  unsuspend: {
    title: (name) => `Unsuspend ${name}?`,
    description:
      'They get back their role, their teams and their access. Revoked tokens stay revoked, and they must connect their own accounts again.',
    confirm: 'Unsuspend',
    busy: 'Unsuspending…',
    destructive: false,
  },
  leave: {
    title: () => 'Leave this workspace?',
    description:
      'You lose access at once. You stay in the members list, and an admin or an owner can let you back in.',
    forAdmins: KEEPS_WORKING,
    confirm: 'Leave workspace',
    busy: 'Leaving…',
    destructive: true,
  },
  'lower-own-role': {
    title: () => 'Make yourself a member?',
    description:
      'You can no longer change the workspace’s configuration, and only another admin or an owner can give you your role back.',
    forAdmins: KEEPS_WORKING,
    confirm: 'Change role',
    busy: 'Changing the role…',
    destructive: true,
  },
};

type MemberConfirmDialogProps = {
  change: MemberChange | null;
  name: string;
  admin: boolean;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
};

export function MemberConfirmDialog({
  change,
  name,
  admin,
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
          <DialogDescription>
            {wording?.description}
            {admin && nonEmpty(wording?.forAdmins) && ` ${wording.forAdmins}`}
          </DialogDescription>
        </DialogHeader>

        {nonEmpty(error) && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            Cancel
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
