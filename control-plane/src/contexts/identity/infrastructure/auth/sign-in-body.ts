import type { IncomingMessage, ServerResponse } from 'node:http';

import { raw } from 'express';

/** The most a request to sign in takes. It holds a provider, a few addresses or a code. */
export const SIGN_IN_BODY_BYTES = 64 * 1024;

type Received = IncomingMessage & { body?: unknown };

interface Refusal {
  readonly status: number;
  readonly message: string;
}

const receive = raw({
  type: () => true,
  limit: SIGN_IN_BODY_BYTES,
  inflate: false,
});

const refusalOf = (failure: unknown): Refusal => {
  if (
    failure instanceof Error &&
    'status' in failure &&
    typeof failure.status === 'number'
  ) {
    return { status: failure.status, message: failure.message };
  }

  return { status: 400, message: 'The body could not be received' };
};

const refuse = (
  response: ServerResponse,
  { status, message }: Refusal,
): void => {
  response
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify({ message }));
};

/** better-auth reads a body of any size. It takes the text of one that was received before. */
export const receiveSignInBody = (
  request: Received,
  response: ServerResponse,
  next: () => void,
): void => {
  receive(request, response, (failure?: unknown) => {
    if (failure !== undefined) {
      refuse(response, refusalOf(failure));
      return;
    }

    const { body } = request;
    request.body =
      Buffer.isBuffer(body) && body.length > 0 ? body.toString() : undefined;
    next();
  });
};
