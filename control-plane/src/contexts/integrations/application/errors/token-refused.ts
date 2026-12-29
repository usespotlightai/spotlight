import { TokenHostNotAgreedError } from '@integrations/application/errors/token-host-not-agreed.error';
import { TokenHostRefusedError } from '@integrations/application/errors/token-host-refused.error';
import type { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import type { ApplicationError } from '@shared-kernel/application/errors/application-error';

// Whether an address takes the token to a server that may not have it, as a redirect can.
export const echoesToken = (
  token: ConnectionToken | null,
  url: string,
): boolean => token !== null && !token.mayGoTo(url) && token.isIn(url);

// Why the token does not go to this address, or null where it may.
export const tokenRefused = (
  token: ConnectionToken,
  url: string,
): ApplicationError | null => {
  const refusal = token.refusalAt(url);

  if (refusal === null) {
    return null;
  }

  const { host } = new URL(url);

  return refusal === 'not-named'
    ? new TokenHostRefusedError(host)
    : new TokenHostNotAgreedError(token.integrationName, host, token.ofPerson);
};
