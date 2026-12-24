import { performance } from 'node:perf_hooks';

import { ThreadedGitHubMarkdown } from '@integrations/infrastructure/webhooks/threaded-github-markdown';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

// A busy machine can need long to start a thread.
const UNHURRIED_MS = 30_000;

const reading = (withinMs = UNHURRIED_MS) => {
  const warn = vi.fn<LoggerPort['warn']>();

  return {
    warn,
    markdown: new ThreadedGitHubMarkdown(
      partial<LoggerPort>({ warn }),
      withinMs,
    ),
  };
};

describe('ThreadedGitHubMarkdown', () => {
  it('keeps a text with no HTML as it is, generics in prose too', async () => {
    const body =
      '## Why\n\n* They give up too soon.\n* Retry `uploads` as Array<string>.';

    await expect(reading().markdown.read(body)).resolves.toBe(body);
  });

  it('converts a text with HTML', async () => {
    const { markdown, warn } = reading();

    await expect(markdown.read('<p>Fix <b>uploads</b></p>')).resolves.toBe(
      'Fix **uploads**',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['takes too long to convert', `a${'<br>'.repeat(16_000)}b`, 300],
    ['has a table without rows', 'See <table></table> there', UNHURRIED_MS],
  ])(
    'keeps a text word for word that %s',
    async (_, text, withinMs) => {
      const { markdown, warn } = reading(withinMs);

      await expect(markdown.read(text)).resolves.toBe(text);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ characters: text.length }),
        'A text from GitHub stays unconverted',
      );
    },
    UNHURRIED_MS,
  );

  it(
    'leaves the main thread free while it converts',
    async () => {
      const text = `<ul><li>a${'<br>'.repeat(16_000)}b</li></ul>`;
      const before = performance.eventLoopUtilization();

      await reading(3_000).markdown.read(text);

      expect(performance.eventLoopUtilization(before).active).toBeLessThan(
        1_500,
      );
    },
    UNHURRIED_MS,
  );
});
