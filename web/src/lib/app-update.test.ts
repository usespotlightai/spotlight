import { afterEach, describe, expect, it, vi } from 'vitest';

import { entryOf, newerBuildServed, updateApp } from '@/lib/app-update';
import { partial } from '@/test/partial';

const shellWith = (entry: string) =>
  `<!doctype html><html><head><script src="/theme.js"></script></head><body><script type="module" crossorigin src="${entry}"></script></body></html>`;

const serving = (body: string, status = 200) =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(body, { status }));

const pageWithReload = () => {
  const reload = vi.fn();

  return {
    target: partial<Window>({ location: partial<Location>({ reload }) }),
    reload,
  };
};

type Worker = { postMessage: (message: unknown, ports: MessagePort[]) => void };

const registered = (worker: Worker | null) => {
  const update = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: vi
        .fn()
        .mockResolvedValue(worker ? { active: worker, update } : undefined),
    },
  });

  return { update };
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('entryOf', () => {
  it('reads the module script of a shell', () => {
    const shell = new DOMParser().parseFromString(
      shellWith('/assets/index-abc.js'),
      'text/html',
    );

    expect(entryOf(shell)).toBe('/assets/index-abc.js');
  });
});

describe('newerBuildServed', () => {
  it('is true when the server serves another build', async () => {
    serving(shellWith('/assets/index-new.js'));

    await expect(newerBuildServed('/assets/index-old.js')).resolves.toBe(true);
  });

  it('is false when the server serves the running build', async () => {
    serving(shellWith('/assets/index-old.js'));

    await expect(newerBuildServed('/assets/index-old.js')).resolves.toBe(false);
  });

  it('is false when the shell does not load', async () => {
    serving('Bad gateway', 502);

    await expect(newerBuildServed('/assets/index-old.js')).resolves.toBe(false);
  });

  it('asks past every cache', async () => {
    const fetched = serving(shellWith('/assets/index-old.js'));

    await newerBuildServed('/assets/index-old.js');

    expect(fetched).toHaveBeenCalledWith('/index.html', { cache: 'no-cache' });
  });
});

describe('updateApp', () => {
  it('reloads once the worker has refreshed the shell', async () => {
    const asked = vi.fn<Worker['postMessage']>((_message, [port]) => {
      port.postMessage('refreshed');
    });
    const { update } = registered({ postMessage: asked });
    const { target, reload } = pageWithReload();

    await updateApp(target);

    expect(asked).toHaveBeenCalledWith('refresh-shell', [
      expect.any(MessagePort),
    ]);
    expect(update).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads after a wait when the worker does not answer', async () => {
    vi.useFakeTimers();
    registered({ postMessage: () => undefined });
    const { target, reload } = pageWithReload();

    const updating = updateApp(target);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(reload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await updating;
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads when no worker is registered', async () => {
    registered(null);
    const { target, reload } = pageWithReload();

    await updateApp(target);

    expect(reload).toHaveBeenCalledOnce();
  });
});
