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
            Connect {actsAs === 'requester' ? 'your' : 'the team’s'} {name}{' '}
            account{again && ' again'}?
          </DialogTitle>
          <DialogDescription>
            {actsAs === 'requester'
              ? 'Tools act as you on tasks you start. If a new address is added, we ask you again.'
              : 'The whole team uses this account. If a new address is added, we ask an admin again.'}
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
            Reading where the access goes…
          </p>
        )}
        {offer.isError && !offer.isFetching && (
          <p role="alert" className="text-destructive text-sm">
            {offer.error.message}
          </p>
        )}

        <DialogFooter className="sm:justify-end">
          <DialogClose render={<Button variant="outline" />}>
            Cancel
          </DialogClose>
          <Button
            variant="default"
            disabled={!shown || connect.isPending}
            onClick={goOn}
          >
            {connect.isPending ? 'Opening…' : `Continue to ${name}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
