import { request } from 'node:http';

import type { INestApplication } from '@nestjs/common';

import { TEST_USER_HEADER } from './app';
import { httpServerOf, addressOf } from './http-server';

export const E2E_REDIS_URL = process.env.SPOTLIGHT_E2E_REDIS_URL;

interface HeardEvent {
  readonly type: string;
  readonly data: unknown;
}

const eventOf = (block: string): HeardEvent | null => {
  let type = 'message';
  const data: string[] = [];

  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) {
      type = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      data.push(line.slice('data:'.length).trim());
    }
  }

  if (data.length === 0) {
    return null;
  }

  try {
    return { type, data: JSON.parse(data.join('\n')) };
  } catch {
    return { type, data: data.join('\n') };
  }
};

export interface WatchedLive {
  readonly heard: HeardEvent[];
  readonly status: () => number | undefined;
  readonly ended: () => boolean;
  readonly of: (type: string) => HeardEvent[];
  readonly close: () => void;
}

export const watchedLive = (
  app: INestApplication,
  personId: string,
  since: readonly string[] = [],
): WatchedLive => {
  const heard: HeardEvent[] = [];
  const { port } = addressOf(httpServerOf(app));
  let buffered = '';
  let status: number | undefined;
  let ended = false;

  const call = request(
    {
      host: '127.0.0.1',
      port,
      path: `/api/me/live${since.length > 0 ? `?${new URLSearchParams(since.map((each) => ['since', each])).toString()}` : ''}`,
      headers: { [TEST_USER_HEADER]: personId, accept: 'text/event-stream' },
    },
    (response) => {
      status = response.statusCode;
      response.setEncoding('utf8');
      response.on('end', () => {
        ended = true;
      });
      response.on('data', (chunk: string) => {
        buffered += chunk;
        const blocks = buffered.split('\n\n');
        buffered = blocks.pop() ?? '';

        for (const block of blocks) {
          const event = eventOf(block);

          if (event) {
            heard.push(event);
          }
        }
      });
    },
  );

  call.on('error', () => {});
  call.end();

  return {
    heard,
    status: () => status,
    ended: () => ended,
    of: (type: string) => heard.filter((each) => each.type === type),
    close: () => {
      call.destroy();
    },
  };
};
