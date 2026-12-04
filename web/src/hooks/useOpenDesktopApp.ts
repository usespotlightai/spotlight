import { useEffect, useRef } from 'react';

import { useDesktopSignInCode } from '@/hooks/api/useDesktopSignInCode';
import { openInDesktop } from '@/lib/desktop';
import { desktopSignedInLink } from '@/lib/desktop-sign-in';

interface OpenedDesktopApp {
  readonly link: string | null;
  readonly failed: boolean;
}

export function useOpenDesktopApp(challenge: string): OpenedDesktopApp {
  const code = useDesktopSignInCode(challenge);
  const { mutate } = code;
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;

    mutate(undefined, {
      onSuccess: (created) => openInDesktop(desktopSignedInLink(created)),
    });
  }, [mutate]);

  return {
    link: code.data === undefined ? null : desktopSignedInLink(code.data),
    failed: code.isError,
  };
}
