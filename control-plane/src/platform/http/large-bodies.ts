import type { IncomingMessage } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import {
  type ControllerRoute,
  controllerRoutesOf,
} from '@platform/http/controller-routes';
import { ACCEPTS_LARGE_BODY } from '@platform/http/decorators/accepts-large-body.decorator';
import { isJson } from '@platform/http/json-content';
import { API_PREFIX } from '@platform/http/routes';
import type { NextFunction, Request, Response } from 'express';

export type LargeBodyRoute = Pick<ControllerRoute, 'method' | 'segments'>;

const patternOf = (route: LargeBodyRoute): RegExp =>
  new RegExp(
    `^/${[API_PREFIX, ...route.segments]
      .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment))
      .join('/')}$`,
  );

const largeBodyRoutesOf = (app: INestApplication): readonly LargeBodyRoute[] =>
  controllerRoutesOf(app).filter(
    (route) => route.method === 'post' && route.marked(ACCEPTS_LARGE_BODY),
  );

export const takingLargeBodies = (
  routes: readonly LargeBodyRoute[],
): ((method: string, path: string) => boolean) => {
  const patterns = routes.map(patternOf);

  return (method, path) =>
    method === 'POST' && patterns.some((route) => route.test(path));
};

const left = new WeakSet<IncomingMessage>();

/** The JSON that is read before anybody knows who sends it. What a route accepts a large body for is left to the route. */
export const isReadAtOnce = (request: IncomingMessage): boolean =>
  !left.has(request) && isJson(request);

export const leavingLargeBodies = (
  app: INestApplication,
): ((request: Request, response: Response, next: NextFunction) => void) => {
  let takesLargeBody: ((method: string, path: string) => boolean) | null = null;

  return (request: Request, _response: Response, next: NextFunction) => {
    takesLargeBody ??= takingLargeBodies(largeBodyRoutesOf(app));

    if (takesLargeBody(request.method, request.path)) {
      left.add(request);
    }

    next();
  };
};
