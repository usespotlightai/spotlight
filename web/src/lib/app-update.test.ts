import { afterEach, describe, expect, it, vi } from 'vitest';

import { entryOf, newerBuildServed } from '@/lib/app-update';

const shellWith = (entry: string) =>
  `<!doctype html><html><head><script src="/theme.js"></script></head><body><script type="module" crossorigin src="${entry}"></script></body></html>`;

const serving = (body: string, status = 200) =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(body, { status }));

afterEach(() => {
  vi.restoreAllMocks();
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
