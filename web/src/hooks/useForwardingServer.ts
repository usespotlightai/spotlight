import { useState } from 'react';

import { desktopApp } from '@/lib/desktop';
import { toast } from '@/lib/toast';

type ForwardingServer = {
  readonly forwardable: boolean;
  readonly forwarding: boolean;
  readonly open: () => void;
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
      title: `Sorry, port ${port} could not be opened`,
      description:
        'The server stopped, or its sandbox is not running. Please try again.',
    });

  const open = () => {
    if (!forward) {
      return;
    }

    setForwarding(true);
    void forward(taskId, port)
      .then((url) => {
        if (url === null) {
          failed();
        }
      }, failed)
      .finally(() => setForwarding(false));
  };

  return { forwardable: forward !== undefined, forwarding, open };
}
