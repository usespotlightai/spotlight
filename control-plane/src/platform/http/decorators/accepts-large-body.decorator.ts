import { applyDecorators, SetMetadata, UseInterceptors } from '@nestjs/common';
import {
  LargeBodyInterceptor,
  LargeBodyOfAnyoneInterceptor,
} from '@platform/http/interceptors/large-body.interceptor';

export const ACCEPTS_LARGE_BODY = Symbol('ACCEPTS_LARGE_BODY');

/** For a route whose guards say who sends: the body of a sender that they refuse is never read. */
export const AcceptsLargeBody = (): MethodDecorator =>
  applyDecorators(
    SetMetadata(ACCEPTS_LARGE_BODY, true),
    UseInterceptors(LargeBodyInterceptor),
  );

/** For a route that has to receive the bytes of a body to say who sends it. It gets JSON as an UnreadJson. */
export const AcceptsLargeBodyOfAnyone = (): MethodDecorator =>
  applyDecorators(
    SetMetadata(ACCEPTS_LARGE_BODY, true),
    UseInterceptors(LargeBodyOfAnyoneInterceptor),
  );
