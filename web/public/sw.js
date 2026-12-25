self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(refreshedApp());
});

const SHELL_CACHE = 'spotlight-shell-v1';
const FILES_CACHE = 'spotlight-files-v1';
const CACHES = [SHELL_CACHE, FILES_CACHE];
const SHELL_URL = '/index.html';
const LIST_URL = '/app-files.json';
const LAST_SHELL_URL = '/last-index.html';
const LAST_LIST_URL = '/last-app-files.json';
const UNBUILT_FILES = new Set(['/theme.js', '/favicon.svg']);
const FETCHED_TOGETHER = 6;

const withoutOldCaches = async () => {
  const names = await caches.keys();

  await Promise.all(
    names
      .filter((name) => name.startsWith('spotlight-'))
      .filter((name) => !CACHES.includes(name))
      .map((name) => caches.delete(name)),
  );
};

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([self.clients.claim(), withoutOldCaches()]));
});

const pathOf = (request) => {
  const url = new URL(request.url);

  return request.method === 'GET' && url.origin === self.location.origin
    ? url.pathname
    : null;
};

const isPage = (request, path) =>
  request.mode === 'navigate' &&
  !path.startsWith('/api/') &&
  !path.startsWith('/assets/') &&
  !/\.[a-z0-9]+$/i.test(path);

const isBuilt = (path) => path.startsWith('/assets/');

const listIn = async (response) => {
  const { pages, others } = await response.json();

  return { pages, all: new Set([...pages, ...others]) };
};

const isUsable = (path, response) =>
  response.ok &&
  !(
    isBuilt(path) &&
    (response.headers.get('Content-Type') ?? '').startsWith('text/html')
  );

const fetched = async (path) => {
  const response = await fetch(path, isBuilt(path) ? {} : { cache: 'no-cache' });

  if (!isUsable(path, response)) {
    throw new Error(`${path} was not served`);
  }

  return response;
};

class NotStored extends Error {}

// The body is read first, so a connection that breaks does not look like a full storage.
const stored = async (cache, path, response) => {
  const { status, headers } = response;
  const whole = new Response(await response.blob(), { status, headers });

  try {
    await cache.put(path, whole);
  } catch {
    throw new NotStored(path);
  }
};

const storeFiles = async (paths) => {
  const files = await caches.open(FILES_CACHE);
  const left = [...paths];

  const next = async () => {
    for (let path = left.shift(); path; path = left.shift()) {
      if (!isBuilt(path) || !(await files.match(path))) {
        await stored(files, path, await fetched(path));
      }
    }
  };

  await Promise.all(Array.from({ length: FETCHED_TOGETHER }, next));
};

const dropFilesOutside = async (...lists) => {
  const files = await caches.open(FILES_CACHE);

  const outside = (await files.keys()).filter((request) => {
    const path = new URL(request.url).pathname;

    return isBuilt(path) && !lists.some((each) => each.all.has(path));
  });

  await Promise.all(outside.map((request) => files.delete(request)));
};

const isSameBuild = (one, other) =>
  one.all.size === other.all.size &&
  [...one.all].every((path) => other.all.has(path));

const startOf = async (page) => [
  ...new Set((await page.text()).match(/\/assets\/[^"'\s>]+/g) ?? []),
];

// The page can be newer than the list when the last update stopped halfway. The build before is kept already then.
const keepBuildBefore = async (shells, list) => {
  const [page, listed] = await Promise.all([
    shells.match(SHELL_URL),
    shells.match(LIST_URL),
  ]);

  if (!page || !listed) {
    return;
  }

  const [before, start] = await Promise.all([
    listIn(listed.clone()),
    startOf(page.clone()),
  ]);

  if (
    !isSameBuild(before, list) &&
    start.every((path) => before.all.has(path))
  ) {
    await Promise.all([
      stored(shells, LAST_LIST_URL, listed),
      stored(shells, LAST_SHELL_URL, page),
    ]);
  }
};

// An open tab can still run the build before this one, so its files stay until the next build.
const keepOnlyTwoBuilds = async (shells, list, listed) => {
  const [before] = await Promise.all([
    shells.match(LAST_LIST_URL),
    stored(shells, LIST_URL, listed),
  ]);

  await dropFilesOutside(list, ...(before ? [await listIn(before)] : []));
};

// The page is replaced after its files are stored, so the app starts offline at one version with all its files.
const refreshApp = async ({ complete, replaced = () => undefined }) => {
  const [response, listed] = await Promise.all([
    fetched(SHELL_URL),
    fetched(LIST_URL),
  ]);
  const [start, list] = await Promise.all([
    startOf(response.clone()),
    listIn(listed.clone()),
  ]);

  if (!start.every((path) => list.all.has(path))) {
    throw new Error('The page and its files are of different builds');
  }

  const needed = [...UNBUILT_FILES, ...start];
  const shells = await caches.open(SHELL_CACHE);

  await storeFiles(complete ? [...needed, ...list.pages] : needed);
  await keepBuildBefore(shells, list);
  await stored(shells, SHELL_URL, response);
  replaced();
  await storeFiles(list.pages);
  await keepOnlyTwoBuilds(shells, list, listed);
};

let turn = Promise.resolve();

// Without room for a complete version, nothing is kept and the app runs from the network.
const inTurn = (options) => {
  const mine = turn.then(async () => {
    try {
      await refreshApp(options);
    } catch (error) {
      if (error instanceof NotStored) {
        await Promise.all(CACHES.map((name) => caches.delete(name)));
      }
    }
  });
  turn = mine;

  return mine;
};

let refreshing = null;

const refreshedApp = () => {
  refreshing ??= inTurn({ complete: true }).finally(() => {
    refreshing = null;
  });

  return refreshing;
};

const shellFor = async (event) => {
  const cached = await caches.match(SHELL_URL, { cacheName: SHELL_CACHE });

  event.waitUntil(refreshedApp());
  return cached ?? fetch(SHELL_URL, { cache: 'no-cache' });
};

const fileFor = async (event, path) => {
  const cached = await caches.match(path, { cacheName: FILES_CACHE });

  if (cached) {
    return cached;
  }

  const response = await fetch(event.request);

  if (isBuilt(path) && isUsable(path, response)) {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(FILES_CACHE)
        .then((files) => files.put(path, copy))
        .catch(() => undefined),
    );
  }

  return response;
};

const returnToShape = async (shape) => {
  const shells = await caches.open(SHELL_CACHE);
  const [page, listed] = await Promise.all([
    shells.match(LAST_SHELL_URL),
    shells.match(LAST_LIST_URL),
  ]);

  if (!page || !listed || (await listed.clone().json()).shape !== shape) {
    return false;
  }

  await Promise.all([
    stored(shells, LIST_URL, listed),
    stored(shells, SHELL_URL, page),
  ]);

  return true;
};

const returnedToShape = (shape) => {
  const mine = turn.then(() => returnToShape(shape)).catch(() => false);
  turn = mine;

  return mine;
};

self.addEventListener('message', (event) => {
  if (event.data?.type === 'return-to-shape') {
    event.waitUntil(
      returnedToShape(event.data.shape).then((returned) =>
        event.ports[0]?.postMessage(returned ? 'returned' : 'kept'),
      ),
    );
    return;
  }

  if (event.data !== 'refresh-shell') {
    return;
  }

  const [answer] = event.ports;
  const replaced = () => answer?.postMessage('refreshed');

  event.waitUntil(inTurn({ complete: false, replaced }).then(replaced));
});

self.addEventListener('fetch', (event) => {
  const path = pathOf(event.request);

  if (path === null) {
    return;
  }

  if (isPage(event.request, path)) {
    event.respondWith(shellFor(event));
  } else if (isBuilt(path) || UNBUILT_FILES.has(path)) {
    event.respondWith(fileFor(event, path));
  }
});

const notificationOf = (event) => {
  try {
    return event.data?.json() ?? null;
  } catch {
    return null;
  }
};

self.addEventListener('push', (event) => {
  const notification = notificationOf(event);

  if (!notification) {
    return;
  }

  event.waitUntil(
    self.registration.showNotification(notification.title, {
      body: notification.body ?? undefined,
      tag: notification.id,
      data: { path: notification.path },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const path = event.notification.data?.path ?? '/';
  const target = new URL(path, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windows) => {
        const open = windows.find(
          (each) => new URL(each.url).origin === self.location.origin,
        );

        if (open) {
          return open.focus().then((focused) => focused.navigate(target));
        }

        return self.clients.openWindow(target);
      }),
  );
});
