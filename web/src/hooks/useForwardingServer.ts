import { useState } from 'react';

import { desktopApp } from '@/lib/desktop';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

type ForwardingServer = {
  readonly forwardable: boolean;
  readonly forwarding: boolean;
  readonly open: () => void;
  readonly openOnceStarted: () => void;
};

export function useForwardingServer(
  taskId: string,
  port: number,
): ForwardingServer {
  const forward = desktopApp()?.forward;
  const [forwarding, setForwarding] = useState(false);

  const failed = () =>
    toast.add({
      type: 'error',
      title: t('common.useForwardingServer.sorryPortPortCouldNot', { port }),
      description: t('common.useForwardingServer.theServerStoppedOrIts'),
    });

  const forwardFor = (starting: boolean) => {
    if (!forward) {
      return;
    }

    setForwarding(true);
    void forward(taskId, port, starting)
      .then((url) => {
        if (url === null) {
          failed();
        }
      }, failed)
      .finally(() => setForwarding(false));
  };

  return {
    forwardable: forward !== undefined,
    forwarding,
    open: () => forwardFor(false),
    openOnceStarted: () => forwardFor(true),
  };
}
