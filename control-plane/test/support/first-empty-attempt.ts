import type { INestApplication } from '@nestjs/common';
import { LongPoll } from '@runs/application/services/long-poll';
import { vi } from 'vitest';

export const firstEmptyAttempt = (app: INestApplication): Promise<void> => {
  const poll = app.get(LongPoll);
  const polled = poll.polled.bind(poll);

  return new Promise((resolve) => {
    const spy = vi
      .spyOn(poll, 'polled')
      .mockImplementation((attempt, wakeOn, until) =>
        polled(
          async () => {
            const found = await attempt();

            if (found === null) {
              spy.mockRestore();
              resolve();
            }

            return found;
          },
          wakeOn,
          until,
        ),
      );
  });
};
