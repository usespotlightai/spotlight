import { useEffect, useRef } from 'react';

import { useSignIn } from '@/hooks/api/useSignIn';

type SignIn = ReturnType<typeof useSignIn>;

export function useSignInOnOpen(callbackURL: string, enabled: boolean): SignIn {
  const signIn = useSignIn(callbackURL);
  const { mutate } = signIn;
  const started = useRef(false);

  useEffect(() => {
    if (!enabled || started.current) {
      return;
    }
    started.current = true;
    mutate();
  }, [enabled, mutate]);

  return signIn;
}
