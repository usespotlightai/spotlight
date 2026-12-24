import { extname, join } from 'node:path';

import { textAsRead } from '@integrations/domain/services/text-as-read';
import { holdsHtml } from '@integrations/infrastructure/webhooks/github.markdown';
import { inThread } from '@platform/threads/in-thread';
import { ThreadSlots } from '@platform/threads/thread-slots';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const WORKER = join(__dirname, `markdown.worker${extname(__filename)}`);

const CONVERTED_WITHIN_MS = 3_000;

const SLOTS = new ThreadSlots(2);

/** Converts on a thread of its own, since Turndown and Marked need seconds for some long texts and deep nesting. */
export class ThreadedGitHubMarkdown {
  constructor(
    private readonly logger: LoggerPort,
    private readonly withinMs = CONVERTED_WITHIN_MS,
  ) {}

  async read(text: string): Promise<string> {
    return holdsHtml(text)
      ? textAsRead(text, await this.converted(text))
      : text;
  }

  private async converted(text: string): Promise<string | null> {
    const late = () =>
      new Error(`took longer than ${this.withinMs / 1000} seconds`);

    try {
      return await SLOTS.within(Date.now() + this.withinMs, late, (within) =>
        inThread<string, string>(WORKER, text, {
          within,
          late,
          failed: (reason) => new Error(reason),
        }),
      );
    } catch (error) {
      this.logger.warn(
        { err: error, characters: text.length },
        'A text from GitHub stays unconverted',
      );

      return null;
    }
  }
}
