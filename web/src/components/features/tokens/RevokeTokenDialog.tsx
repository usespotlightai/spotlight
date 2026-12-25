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
import { useRevokeWorkspaceToken } from '@/hooks/api/useRevokeWorkspaceToken';
import { useDelayedValue } from '@/hooks/useDelayedValue';
import { t } from '@/lib/i18n';
import type { WorkspaceToken } from '@/lib/token';

const CLOSING_MS = 150;

type RevokeTokenDialogProps = {
  workspaceId: string | undefined;
  token: WorkspaceToken | null;
  onClose: () => void;
};

export function RevokeTokenDialog({
  workspaceId,
  token,
  onClose,
}: RevokeTokenDialogProps) {
  const revoke = useRevokeWorkspaceToken(workspaceId);
  const shown = useDelayedValue(token, CLOSING_MS);
  const revoking = revoke.isPending || revoke.isSuccess;

  return (
    <Dialog
      open={token !== null}
      onOpenChange={(open) => !open && onClose()}
      onOpenChangeComplete={(open) => !open && revoke.reset()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('tokens.revokeTokenDialog.revokeName', {
              name: shown?.name ?? '',
            })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'tokens.revokeTokenDialog.spotlightImmediatelyStopsAcceptingThis',
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t('tokens.revokeTokenDialog.keepIt')}
          </DialogClose>
          <Button
            variant="destructive"
            disabled={!token || revoking}
            onClick={() =>
              token && revoke.mutate(token, { onSuccess: onClose })
            }
          >
            {revoking
              ? t('tokens.revokeTokenDialog.revoking')
              : t('tokens.revokeTokenDialog.revokeToken')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
