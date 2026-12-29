import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, RequestHandler, Response } from 'express';

const SERVER_ERROR: number = HttpStatus.INTERNAL_SERVER_ERROR;

export type Received = Request & { rawBody?: Buffer };

const refusalOf = (failure: unknown): Error => {
  if (!(failure instanceof Error)) {
    return new Error('The body could not be received');
  }

  return 'status' in failure &&
    typeof failure.status === 'number' &&
    failure.status < SERVER_ERROR
    ? new HttpException(failure.message, failure.status)
    : failure;
};

export const announcesBody = ({ headers }: Request): boolean =>
  headers['transfer-encoding'] !== undefined ||
  Number(headers['content-length'] ?? 0) > 0;

/** Lets a reader of the body library receive the body, and says why it refused one. */
export const receivedBy = async (
  reader: RequestHandler,
  request: Request,
  response: Response,
): Promise<void> => {
  // A body that can no longer be read counts as read already, so the handler would run without one.
  if (announcesBody(request) && !request.socket.readable) {
    throw new BadRequestException('The sender left');
  }

  // What unpacks a compressed body waits for ever for the rest of one whose sender left.
  const failure = await new Promise<unknown>((resolve) => {
    response.once('close', () =>
      resolve(new BadRequestException('The sender left')),
    );
    void reader(request, response, resolve);
  });

  if (failure !== undefined) {
    throw refusalOf(failure);
  }
};

/** As `receivedBy`, but hangs up on a sender who takes longer. */
export const receivedWithin = async (
  ms: number,
  reader: RequestHandler,
  request: Request,
  response: Response,
): Promise<void> => {
  const late = setTimeout(() => request.destroy(), ms);

  try {
    await receivedBy(reader, request, response);
  } finally {
    clearTimeout(late);
  }
};
