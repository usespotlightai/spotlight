import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  LARGE_BODY_BYTES,
  ORDINARY_BODY_BYTES,
} from '@platform/http/body-limits';
import { charsetOf, isJson } from '@platform/http/json-content';
import { Places } from '@platform/http/places';
import { UnreadJson } from '@platform/http/unread-json';
import type { Request, RequestHandler, Response } from 'express';
import { json, raw } from 'express';
import type { Observable } from 'rxjs';

type Received = Request & { rawBody?: Buffer };

const parse = json({
  limit: LARGE_BODY_BYTES,
  verify: (request: Received, _response, bytes) => {
    request.rawBody = bytes;
  },
});

const receive = raw({ limit: LARGE_BODY_BYTES, type: () => true });

const receivedBy = async (
  reader: RequestHandler,
  request: Request,
  response: Response,
): Promise<void> => {
  // A body that can no longer be read counts as read already, so the handler would run without one.
  if (!request.socket.readable) {
    throw new BadRequestException('The sender left');
  }

  // What unpacks a compressed body waits for ever for the rest of one whose sender left.
  const failure = await new Promise<unknown>((resolve) => {
    response.once('close', () =>
      resolve(new BadRequestException('The sender left')),
    );
    void reader(request, response, resolve);
  });

  if (failure instanceof SyntaxError) {
    throw new BadRequestException(failure.message);
  }

  if (failure !== undefined) {
    throw failure instanceof Error
      ? failure
      : new Error('The body could not be received');
  }
};

/** Reads a large body once the guards let the request in. */
@Injectable()
export class LargeBodyInterceptor implements NestInterceptor {
  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();

    if (isJson(request)) {
      await receivedBy(parse, request, http.getResponse<Response>());
    }

    return next.handle();
  }
}

// Each takes up to three times the size of its body for a moment, and as many as want can send one.
const places = new Places(2);

// GitHub waits 10 seconds for its answer.
const WAIT_MS = 5_000;

// The few places are free again soon, whoever holds them. The least is twice what GitHub waits.
const LEAST_RECEIVE_MS = 20_000;

const MOST_RECEIVE_MS = 60_000;

const BYTES_PER_MS = 1_250;

const statedBytes = ({ headers }: Pick<Request, 'headers'>): number =>
  Number(headers['content-length'] ?? Number.NaN);

const receiveMs = (request: Pick<Request, 'headers'>): number =>
  Math.min(
    MOST_RECEIVE_MS,
    LEAST_RECEIVE_MS + (statedBytes(request) || 0) / BYTES_PER_MS,
  );

const RETRY_AFTER_SECONDS = 60;

const isOrdinary = (request: Pick<Request, 'headers'>): boolean =>
  request.headers['content-encoding'] === undefined &&
  statedBytes(request) <= ORDINARY_BODY_BYTES;

/** Receives the bytes of a body that anyone can have sent, few large ones at once, and leaves them unread. */
@Injectable()
export class LargeBodyOfAnyoneInterceptor implements NestInterceptor {
  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const request = http.getRequest<Received>();

    if (isJson(request)) {
      await this.receive(request, http.getResponse<Response>());
    }

    return next.handle();
  }

  private async receive(request: Received, response: Response): Promise<void> {
    const charset = charsetOf(request);
    UnreadJson.canRead(charset);

    if (!isOrdinary(request)) {
      await this.takePlace(request, response);
    }

    const late = setTimeout(() => request.destroy(), receiveMs(request));

    try {
      await receivedBy(receive, request, response);
    } finally {
      clearTimeout(late);
    }

    const bytes: unknown = request.body;

    if (Buffer.isBuffer(bytes)) {
      request.rawBody = bytes;
      request.body = new UnreadJson(bytes, charset);
    }
  }

  private async takePlace(request: Request, response: Response): Promise<void> {
    const leave = await places.take(WAIT_MS);

    if (!leave) {
      response.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
      throw new ServiceUnavailableException(
        'Too many large bodies are coming in at once. Try again later.',
      );
    }

    if (request.socket.destroyed) {
      leave();
    } else {
      response.once('close', leave);
    }
  }
}
