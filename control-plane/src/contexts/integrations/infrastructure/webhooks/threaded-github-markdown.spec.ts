import { performance } from 'node:perf_hooks';

import { ThreadedGitHubMarkdown } from '@integrations/infrastructure/webhooks/threaded-github-markdown';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

// A busy machine can need long to start a thread, and one that runs from source needs more work for it.
const UNHURRIED = { withinMs: 30_000, workingMs: 30_000 };

const NO_ROWS = 'See <table></table> there';

// Marked looks for the end of each of these from each of them.
const LABORIOUS = `<br>${'![**http://'.repeat(20_000)}`;

const reading = (limits = UNHURRIED) => {
  const warn = vi.fn<LoggerPort['warn']>();

  return {
    warn,
    markdown: new ThreadedGitHubMarkdown(partial<LoggerPort>({ warn }), limits),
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
  }, 30_000);

  it.each([
    ['takes too much work', LABORIOUS, { ...UNHURRIED, workingMs: 100 }],
    ['is late', NO_ROWS, { ...UNHURRIED, withinMs: 1 }],
    ['has a table without rows', NO_ROWS, UNHURRIED],
  ])(
    'keeps a text word for word that %s',
    async (_, text, limits) => {
      const { markdown, warn } = reading(limits);

      await expect(markdown.read(text)).resolves.toBe(text);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ characters: text.length }),
        'A text from GitHub stays unconverted',
      );
    },
    30_000,
  );

  it('does not try a text again that took too much work', async () => {
    const { markdown, warn } = reading({ ...UNHURRIED, workingMs: 100 });

    await markdown.read(LABORIOUS);
    await expect(markdown.read(LABORIOUS)).resolves.toBe(LABORIOUS);

    expect(warn).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('tries a text again that was only late', async () => {
    const { markdown, warn } = reading({ ...UNHURRIED, withinMs: 1 });

    await markdown.read(NO_ROWS);
    await markdown.read(NO_ROWS);

    expect(warn).toHaveBeenCalledTimes(2);
  }, 30_000);

  it('leaves the main thread free while it converts', async () => {
    const before = performance.eventLoopUtilization();

    await reading({ ...UNHURRIED, workingMs: 3_000 }).markdown.read(LABORIOUS);

    expect(performance.eventLoopUtilization(before).active).toBeLessThan(1_500);
  }, 30_000);
});
