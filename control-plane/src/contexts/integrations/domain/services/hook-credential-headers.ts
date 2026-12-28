/** The headers of a hook's request by which its service knows that Spotlight sent it, or with which it calls back. */
export const HOOK_CREDENTIAL_HEADERS: readonly string[] = [
  'authorization',
  'spotlight-callback-token',
  'webhook-signature',
];
