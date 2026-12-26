import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ANONYMOUS_BODY_BYTES,
  ANONYMOUS_BODY_VALUES,
  ORDINARY_BODY_BYTES,
} from '@platform/http/body-limits';
import { ACCEPTS_LARGE_BODY } from '@platform/http/decorators/accepts-large-body.decorator';
import { ALLOW_ANONYMOUS } from '@platform/http/decorators/allow-anonymous.decorator';
import { charsetOf, isJson } from '@platform/http/json-content';
import {
  announcesBody,
  type Received,
  receivedBy,
  receivedWithin,
} from '@platform/http/received';
import { UnreadJson } from '@platform/http/unread-json';
import type { RequestHandler, Response } from 'express';
import { raw, urlencoded } from 'express';

const receivingJson = (limit: number) =>
  raw({ limit, type: isJson, inflate: false });

const receiveOrdinary = receivingJson(ORDINARY_BODY_BYTES);

const receiveAnonymous = receivingJson(ANONYMOUS_BODY_BYTES);

// Who can be anyone holds what came of a body for no longer than that.
const ANONYMOUS_RECEIVE_MS = 20_000;

// Webhooks verify signed forms too, so a form keeps its bytes.
const readForm = urlencoded({
  extended: true,
  inflate: false,
  verify: (request: Received, _response, bytes) => {
    request.rawBody = bytes;
  },
});

/**
 * Reads the body of every request that the guards before it let in, except a large one, which its route receives. As an
 * interceptor it would make each event stream answer 200 before its route can refuse.
 */
@Injectable()
export class BodyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<true> {
    if (context.getType() === 'http') {
      const http = context.switchToHttp();

      await this.read(
        http.getRequest<Received>(),
        http.getResponse<Response>(),
        context,
      );
    }

    return true;
  }

  private async read(
    request: Received,
    response: Response,
    context: ExecutionContext,
  ): Promise<void> {
    const anonymous = this.marked(ALLOW_ANONYMOUS, context);

    if (!isJson(request)) {
      await this.receive(readForm, request, response, anonymous);
    } else if (!this.marked(ACCEPTS_LARGE_BODY, context)) {
      await this.readJson(request, response, anonymous);
    }
  }

  private async receive(
    reader: RequestHandler,
    request: Received,
    response: Response,
    anonymous: boolean,
  ): Promise<void> {
    await (anonymous
      ? receivedWithin(ANONYMOUS_RECEIVE_MS, reader, request, response)
      : receivedBy(reader, request, response));
  }

  private async readJson(
    request: Received,
    response: Response,
    anonymous: boolean,
  ): Promise<void> {
    const charset = charsetOf(request);

    if (announcesBody(request)) {
      UnreadJson.canRead(charset);
    }

    await this.receive(
      anonymous ? receiveAnonymous : receiveOrdinary,
      request,
      response,
      anonymous,
    );

    const bytes: unknown = request.body;

    if (!Buffer.isBuffer(bytes)) {
      return;
    }

    const unread = new UnreadJson(bytes, charset);

    if (anonymous && unread.hasMoreValuesThan(ANONYMOUS_BODY_VALUES)) {
      throw new PayloadTooLargeException(
        `The body has more than ${ANONYMOUS_BODY_VALUES} values`,
      );
    }

    request.rawBody = bytes;
    request.body = unread.read();
  }

  private marked(marker: symbol, context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean | undefined>(marker, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }
}
