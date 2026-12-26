import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import type { INestApplication } from '@nestjs/common';
import { ApplicationConfig } from '@nestjs/core';
import {
  ANONYMOUS_BODY_BYTES,
  ANONYMOUS_BODY_VALUES,
  ORDINARY_BODY_BYTES,
} from '@platform/http/body-limits';
import {
  type ControllerRoute,
  controllerRoutesOf,
} from '@platform/http/controller-routes';
import { ACCEPTS_LARGE_BODY } from '@platform/http/decorators/accepts-large-body.decorator';
import { ALLOW_ANONYMOUS } from '@platform/http/decorators/allow-anonymous.decorator';
import { BodyGuard } from '@platform/http/guards/body.guard';
import { API_PREFIX } from '@platform/http/routes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, TEST_USER_HEADER } from './support/app';
import { addressOf, httpServerOf } from './support/http-server';

const NOT_JSON = '{not json';

const AT_ONCE = 20;

const WITH_BODY = new Set(['post', 'put', 'patch', 'delete']);

const listOf = (values: number): string =>
  `[${Array.from({ length: values }, () => '0').join(',')}]`;

const textOf = (bytes: number): string => `{"a":"${'a'.repeat(bytes - 8)}"}`;

describe('who has a body read (e2e)', () => {
  let app: INestApplication;

  const send = async (
    method: string,
    path: string,
    body: string | Uint8Array<ArrayBuffer>,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; type: string | null; text: string }> => {
    const { port } = addressOf(httpServerOf(app));
    const answer = await fetch(`http://127.0.0.1:${port}/${path}`, {
      method: method.toUpperCase(),
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

    return {
      status: answer.status,
      type: answer.headers.get('content-type'),
      text: await answer.text(),
    };
  };

  const routesWithBody = (): readonly ControllerRoute[] =>
    controllerRoutesOf(app).filter(({ method }) => WITH_BODY.has(method));

  const answersOf = async (
    routes: readonly ControllerRoute[],
    body: string | Uint8Array<ArrayBuffer>,
    headers: Record<string, string> = {},
  ): Promise<readonly (readonly [string, number])[]> => {
    const answers: (readonly [string, number])[] = [];

    for (let at = 0; at < routes.length; at += AT_ONCE) {
      answers.push(
        ...(await Promise.all(
          routes.slice(at, at + AT_ONCE).map(async (route) => {
            const path = [
              API_PREFIX,
              ...route.segments.map((each) =>
                each.startsWith(':') ? randomUUID() : each,
              ),
            ].join('/');
            const { status } = await send(route.method, path, body, headers);

            return [route.name, status] as const;
          }),
        )),
      );
    }

    return answers;
  };

  beforeAll(async () => {
    app = await openApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // Whoever reads the body finds that it is no JSON, and answers 400.
  it('reads no body before the guards let the request in, on any route', async () => {
    const guarded = routesWithBody().filter(
      (route) => !route.marked(ALLOW_ANONYMOUS),
    );
    const answers = await answersOf(guarded, NOT_JSON);

    expect(answers.length).toBeGreaterThan(100);
    // The routes of the deployment's own team answer as if they were not there.
    expect(
      answers.filter(([, status]) => status !== 401 && status !== 404),
    ).toEqual([]);
    expect((await send('post', 'api/nothing-here', NOT_JSON)).status).toBe(404);
  });

  it('reads little of a body on any route that anyone can call', async () => {
    const open = routesWithBody().filter(
      (route) =>
        route.marked(ALLOW_ANONYMOUS) && !route.marked(ACCEPTS_LARGE_BODY),
    );
    const refusedWith = async (
      status: number,
      body: string | Uint8Array<ArrayBuffer>,
      headers?: Record<string, string>,
    ) =>
      expect(
        (await answersOf(open, body, headers)).filter(
          ([, answered]) => answered !== status,
        ),
      ).toEqual([]);

    expect(open.length).toBeGreaterThan(10);
    await refusedWith(413, textOf(ANONYMOUS_BODY_BYTES + 1));
    await refusedWith(413, listOf(ANONYMOUS_BODY_VALUES + 1));
    await refusedWith(415, new Uint8Array(gzipSync('{}')), {
      'content-encoding': 'gzip',
    });
    // What is within the limits is read.
    await refusedWith(400, `${textOf(ANONYMOUS_BODY_BYTES - 1)}x`);
  });

  it('reads the body after every other guard', () => {
    const config = app.get(ApplicationConfig, { strict: false });
    const guards = config.getGlobalGuards();

    expect(guards.length).toBeGreaterThan(1);
    expect(guards[guards.length - 1]).toBeInstanceOf(BodyGuard);
    // Nest asks a guard made for each request after all of these.
    expect(config.getGlobalRequestGuards()).toEqual([]);
  });

  it('lets an event stream refuse before it answers', async () => {
    const { port } = addressOf(httpServerOf(app));
    const { status } = await fetch(
      `http://127.0.0.1:${port}/api/runs/${randomUUID()}/stream`,
      { headers: { [TEST_USER_HEADER]: randomUUID() } },
    );

    expect(status).toBe(404);
  });

  it('reads the body of who is signed in, and says why it refuses one', async () => {
    const signedIn = { [TEST_USER_HEADER]: randomUUID() };
    const workspaces = (body: string, headers: Record<string, string> = {}) =>
      send('post', 'api/workspaces', body, { ...signedIn, ...headers });

    expect((await workspaces(textOf(ORDINARY_BODY_BYTES + 1))).status).toBe(
      413,
    );
    expect((await workspaces(NOT_JSON)).status).toBe(400);
    expect((await workspaces('5')).status).toBe(400);
    expect(
      (await workspaces('{}', { 'content-encoding': 'gzip' })).status,
    ).toBe(415);
    expect(
      (
        await workspaces('{}', {
          'content-type': 'application/json; charset=latin1',
        })
      ).status,
    ).toBe(415);
  });
});
