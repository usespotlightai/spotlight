import type { IncomingMessage, ServerResponse } from 'node:http';

import { describe, expect, it, vi } from 'vitest';

import { partial } from '../src/test/partial.ts';
import { answerApiUnavailable, UNAVAILABLE_BODY } from './api-unavailable.ts';

const answer = (url: string) => {
  const headers = new Map<string, string>();
  const response = {
    statusCode: 200,
    setHeader: (name: string, value: string) => {
      headers.set(name, value);
      return partial<ServerResponse>({});
    },
    end: vi.fn(),
  };
  const next = vi.fn();

  answerApiUnavailable(
    partial<IncomingMessage>({ url }),
    partial<ServerResponse>(response),
    next,
  );

  return { response, headers, next };
};

describe('answerApiUnavailable', () => {
  it.each(['/api', '/api/workspaces', '/api/auth/get-session', '/api?x=1'])(
    'answers %s with a 503 in JSON instead of the app page',
    (url) => {
      const { response, headers, next } = answer(url);

      expect(next).not.toHaveBeenCalled();
      expect(response.statusCode).toBe(503);
      expect(headers.get('Content-Type')).toBe('application/json');
      expect(response.end).toHaveBeenCalledWith(UNAVAILABLE_BODY);
    },
  );

  it.each(['/', '/login', '/w/acme', '/apiary', '/src/main.tsx'])(
    'leaves %s to the app',
    (url) => {
      const { response, next } = answer(url);

      expect(next).toHaveBeenCalledOnce();
      expect(response.end).not.toHaveBeenCalled();
    },
  );
});
