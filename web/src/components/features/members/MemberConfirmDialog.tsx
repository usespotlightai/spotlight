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
import { isAdmin, type Role } from '@/lib/role';

const CLOSING_MS = 150;

// Only an admin or an owner creates tokens and trusts, or invites.
const keepsWorking = (role: Role): string =>
  isAdmin(role)
    ? ' Tokens and OIDC trusts you created keep working, and invitations you sent stop.'
    : '';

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
    title: (name) => `Unsuspend ${name}?`,
    description: () =>
      'They get back their role, their teams and their access. Revoked tokens stay revoked, and they must connect their own accounts again.',
    confirm: 'Unsuspend',
    busy: 'Unsuspending…',
    destructive: false,
  },
  leave: {
    title: () => 'Leave this workspace?',
    description: (role) =>
      `You lose access at once. You stay in the members list, and ${role === 'owner' ? 'another owner' : 'an admin or an owner'} can let you back in.${keepsWorking(role)}`,
    confirm: 'Leave workspace',
    busy: 'Leaving…',
    destructive: true,
  },
  'lower-own-role': {
    title: () => 'Make yourself a member?',
    description: (role) =>
      `You can no longer change the workspace’s configuration, and only ${role === 'owner' ? 'another owner' : 'another admin or an owner'} can give you your role back.${keepsWorking(role)}`,
    confirm: 'Change role',
    busy: 'Changing the role…',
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
