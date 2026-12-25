import { useState } from 'react';

import { ConnectionOffer } from '@/components/shared/ConnectionOffer';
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
import { useConnectIntegration } from '@/hooks/api/useConnectIntegration';
import { useConnectionOffer } from '@/hooks/api/useConnectionOffer';
import { type Agreed, agreedTo, newFirst } from '@/lib/connection-offer';
import { t } from '@/lib/i18n';

const titleOf = (name: string, yours: boolean, again: boolean): string => {
  if (yours) {
    return again
      ? t('shared.connectDialog.connectYoursAgain', { name })
      : t('shared.connectDialog.connectYours', { name });
  }

  return again
    ? t('shared.connectDialog.connectTheTeamsAgain', { name })
    : t('shared.connectDialog.connectTheTeams', { name });
};

type ConnectDialogProps = {
  teamId: string;
  integration: string;
  name: string;
  actsAs?: 'requester';
  again?: boolean;
  returnTo?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function ConnectDialog({
  teamId,
  integration,
  name,
  actsAs,
  again = false,
  returnTo,
  open,
  onOpenChange,
}: ConnectDialogProps) {
  const connect = useConnectIntegration(teamId);
  const offer = useConnectionOffer({
    teamId,
    integration,
    actsAs,
    enabled: open,
  });
  // What the person agreed to last. Where the integration was changed meanwhile, the list they get next differs from it.
  const [seen, setSeen] = useState<Agreed | null>(null);
  // Nobody agrees to a list that is being read again.
  const shown =
    offer.isFetching || offer.isError || !offer.data
      ? undefined
      : newFirst(offer.data, seen);

  const change = (next: boolean) => {
    if (!next) {
      setSeen(null);
      connect.reset();
    }

    onOpenChange(next);
  };

  const goOn = () => {
    if (!shown) {
      return;
    }

    const agreed = agreedTo(shown);

    setSeen(agreed);
    connect.mutate({ integration, actsAs, returnTo, agreed });
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="flex flex-col">
        <DialogHeader>
          <DialogTitle>
            {titleOf(name, actsAs === 'requester', again)}
          </DialogTitle>
          <DialogDescription>
            {actsAs === 'requester'
              ? t('shared.connectDialog.toolsActAsYou')
              : t('shared.connectDialog.theWholeTeamUsesIt')}
          </DialogDescription>
        </DialogHeader>

        {connect.isError && (
          <p role="alert" className="text-destructive text-sm">
            {connect.error.message}
          </p>
        )}
        {shown && (
          <div className="-m-1 min-h-0 overflow-y-auto overscroll-contain p-1">
            <ConnectionOffer offer={shown} />
          </div>
        )}
        {offer.isFetching && (
          <p className="text-muted-foreground text-sm">
            {t('shared.connectDialog.readingWhereTheAccessGoes')}
          </p>
        )}
        {offer.isError && !offer.isFetching && (
          <p role="alert" className="text-destructive text-sm">
            {offer.error.message}
          </p>
        )}

        <DialogFooter className="sm:justify-end">
          <DialogClose render={<Button variant="outline" />}>
            {t('shared.connectDialog.cancel')}
          </DialogClose>
          <Button
            variant="default"
            disabled={!shown || connect.isPending}
            onClick={goOn}
          >
            {connect.isPending
              ? t('shared.connectDialog.opening')
              : t('shared.connectDialog.continueToName', { name })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
