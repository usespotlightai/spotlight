import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  path.resolve(import.meta.dirname, '../../public/sw.js'),
  'utf8',
);
const ORIGIN = 'https://spotlight.test';

type Build = {
  readonly name: string;
  readonly pages: readonly string[];
  readonly shape?: string;
};

type Heard = {
  readonly request?: object;
  readonly data?: unknown;
  readonly ports?: readonly { postMessage: (message: string) => void }[];
  readonly waitUntil: (work: Promise<unknown>) => void;
  readonly respondWith: (answer: Promise<Response>) => void;
};

const pathIn = (request: string | { readonly url: string }) =>
  new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;

const browser = () => {
  const stores = new Map<string, Map<string, Response>>();
  const listeners = new Map<string, (event: Heard) => void>();
  const server = {
    online: true,
    full: false,
    build: { name: 'one', pages: ['/assets/one-page.js'] } as Build,
    missing: new Set<string>(),
    failing: new Set<string>(),
    breaking: new Set<string>(),
    asked: [] as string[],
  };

  const served = async (request: string | { readonly url: string }) => {
    const asked = pathIn(request);
    const { name, pages, shape = name } = server.build;
    server.asked.push(asked);

    if (server.failing.has(asked)) {
      return new Response('Bad gateway', { status: 502 });
    }

    if (server.breaking.has(asked)) {
      return new Response(
        new ReadableStream({
          start: (body) => body.error(new TypeError('network error')),
        }),
      );
    }

    if (!server.online || server.missing.has(asked)) {
      throw new TypeError('Failed to fetch');
    }

    if (asked === '/index.html') {
      return new Response(
        `<script src="/theme.js"></script><script src="/assets/${name}.js"></script>`,
      );
    }

    if (asked === '/app-files.json') {
      return Response.json({
        shape,
        pages: [`/assets/${name}.js`, ...pages],
        others: [`/assets/${name}-grammar.js`],
      });
    }

    return new Response(`${name} ${asked}`);
  };

  const cacheOf = (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);

    return {
      match: async (key: string) => store.get(pathIn(key))?.clone(),
      put: async (key: string, response: Response) => {
        if (server.full && pathIn(key).startsWith('/assets/')) {
          throw new DOMException('No room', 'QuotaExceededError');
        }
        const { status, headers } = response;
        const body = await response.arrayBuffer();
        store.set(pathIn(key), new Response(body, { status, headers }));
      },
      keys: async () =>
        [...store.keys()].map((each) => ({ url: ORIGIN + each })),
      delete: async (request: { readonly url: string }) =>
        store.delete(pathIn(request)),
    };
  };

  const caches = {
    open: async (name: string) => cacheOf(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (key: string, { cacheName }: { readonly cacheName: string }) =>
      cacheOf(cacheName).match(key),
  };

  const self = {
    addEventListener: (type: string, listener: (event: Heard) => void) =>
      listeners.set(type, listener),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
    location: { origin: ORIGIN },
  };

  // eslint-disable-next-line typescript/no-implied-eval, typescript/no-unsafe-call -- a service worker is a classic script with its own globals
  new Function('self', 'caches', 'fetch', SOURCE)(self, caches, served);

  const told = async (type: string, event: Partial<Heard> = {}) => {
    const work: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    listeners.get(type)?.({
      waitUntil: (each) => {
        work.push(each);
      },
      respondWith: (each) => {
        answer = each;
      },
      ...event,
    });

    const response = await answer?.catch(() => undefined);
    await Promise.all(work);

    return response?.text();
  };

  const answersTo = async (data: unknown) => {
    const answers: string[] = [];
    await told('message', {
      data,
      ports: [{ postMessage: (message) => answers.push(message) }],
    });

    return answers;
  };

  return {
    server,
    install: () => told('install'),
    visit: (at: string) =>
      told('fetch', {
        request: { url: ORIGIN + at, method: 'GET', mode: 'navigate' },
      }),
    load: (at: string) =>
      told('fetch', {
        request: { url: ORIGIN + at, method: 'GET', mode: 'cors' },
      }),
    update: async () => answersTo('refresh-shell'),
    returnTo: async (shape: string) =>
      answersTo({ type: 'return-to-shape', shape }),
  };
};

describe('the service worker', () => {
  let world: ReturnType<typeof browser>;

  beforeEach(async () => {
    world = browser();
    await world.install();
  });

  it('starts the app offline after one visit, on any page', async () => {
    world.server.online = false;

    expect(await world.visit('/w/acme/inbox')).toContain('/assets/one.js');
    expect(await world.load('/assets/one.js')).toBe('one /assets/one.js');
    expect(await world.load('/assets/one-page.js')).toContain('one');
    expect(await world.load('/theme.js')).toBe('one /theme.js');
  });

  it('keeps the old version with all its files while a file of the new one is missing', async () => {
    world.server.build = { name: 'two', pages: ['/assets/two-page.js'] };
    world.server.missing.add('/assets/two-page.js');
    await world.visit('/');

    expect(await world.visit('/')).toContain('/assets/one.js');
    expect(await world.load('/assets/one-page.js')).toContain('one');
  });

  it('moves to the new version once it has all its files, and drops the older ones after the next', async () => {
    world.server.build = { name: 'two', pages: ['/assets/two-page.js'] };
    await world.visit('/');
    expect(await world.visit('/')).toContain('/assets/two.js');
    world.server.build = { name: 'three', pages: [] };
    await world.visit('/');

    world.server.online = false;
    expect(await world.load('/assets/two-page.js')).toContain('two');
    expect(await world.load('/assets/one-page.js')).toBeUndefined();
  });

  it('keeps the old version when the list of files is not served', async () => {
    world.server.build = { name: 'two', pages: [] };
    world.server.failing.add('/app-files.json');
    await world.visit('/');
    world.server.online = false;

    expect(await world.visit('/')).toContain('/assets/one.js');
    expect(await world.load('/assets/one.js')).toContain('one');
  });

  it('keeps the old version when the connection breaks inside a file', async () => {
    world.server.build = { name: 'two', pages: [] };
    world.server.breaking.add('/assets/two.js');
    await world.visit('/');
    world.server.online = false;

    expect(await world.visit('/')).toContain('/assets/one.js');
    expect(await world.load('/assets/one.js')).toContain('one');
  });

  it('keeps the files of the build before, however often the app is opened', async () => {
    world.server.build = { name: 'two', pages: [] };
    await world.visit('/');
    await world.visit('/');
    await world.visit('/');
    world.server.online = false;

    expect(await world.load('/assets/one-page.js')).toContain('one');
  });

  it('keeps no page when a new version does not fit', async () => {
    world.server.build = { name: 'two', pages: [] };
    world.server.full = true;
    await world.visit('/');
    world.server.build = { name: 'three', pages: [] };

    expect(await world.visit('/')).toContain('/assets/three.js');
  });

  it('replaces the page at once when the person updates', async () => {
    world.server.build = { name: 'two', pages: ['/assets/two-page.js'] };
    world.server.missing.add('/assets/two-page.js');

    expect(await world.update()).toContain('refreshed');
    expect(await world.visit('/')).toContain('/assets/two.js');
  });

  describe('returning to the data of the version before', () => {
    const two = { name: 'two', pages: ['/assets/two-page.js'] };

    it('opens the version that saved the data, with all its files', async () => {
      world.server.build = two;
      await world.visit('/');
      world.server.online = false;
      expect(await world.visit('/')).toContain('/assets/two.js');

      expect(await world.returnTo('one')).toEqual(['returned']);
      expect(await world.visit('/')).toContain('/assets/one.js');
      expect(await world.load('/assets/one-page.js')).toContain('one');
    });

    it('moves to the new version again once there is a connection', async () => {
      world.server.build = two;
      await world.visit('/');
      await world.returnTo('one');
      await world.visit('/');
      world.server.online = false;

      expect(await world.visit('/')).toContain('/assets/two.js');
      expect(await world.returnTo('one')).toEqual(['returned']);
    });

    it('keeps the running version when the one before saved other data', async () => {
      world.server.build = two;
      await world.visit('/');

      expect(await world.returnTo('zero')).toEqual(['kept']);
      expect(await world.visit('/')).toContain('/assets/two.js');
    });

    it('still knows the version before after an update that stopped halfway', async () => {
      world.server.build = two;
      world.server.missing.add('/assets/two-page.js');
      await world.update();
      world.server.missing.clear();
      await world.visit('/');
      world.server.online = false;

      expect(await world.returnTo('one')).toEqual(['returned']);
      expect(await world.visit('/')).toContain('/assets/one.js');
      expect(await world.load('/assets/one-page.js')).toContain('one');
    });
  });

  it('stores another file of the app once it is used', async () => {
    await world.load('/assets/one-grammar.js');
    world.server.online = false;

    expect(await world.load('/assets/one-grammar.js')).toContain('one');
  });

  it('runs the app from the network when the browser has no room', async () => {
    world = browser();
    world.server.full = true;
    await world.install();

    expect(await world.visit('/')).toContain('/assets/one.js');
    expect(await world.load('/assets/one.js')).toContain('one');
  });

  it.each(['/api/auth/callback', '/sw.js', '/email-logo.png'])(
    'leaves %s to the server',
    async (at) => {
      expect(await world.visit(at)).toBeUndefined();
    },
  );
});
