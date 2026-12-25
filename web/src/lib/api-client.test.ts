import { afterEach, describe, expect, it, vi } from 'vitest';

import { listMemberWorkspaces } from '@/lib/api';
import {
  checkAnswers,
  createClientConfig,
  UnreadableAnswer,
} from '@/lib/api-client';
import { createClient, createConfig, mergeHeaders } from '@/lib/api/client';
import { client } from '@/lib/api/client.gen';
import { failureMessage, withSentRequest } from '@/lib/request-failure';

const answering = (response: Response) => {
  const fetch = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

const checkedClient = () => {
  const checked = createClient(
    createClientConfig(createConfig({ baseUrl: 'http://localhost/api' })),
  );
  checkAnswers(checked);
  checked.interceptors.error.use(withSentRequest);
  return checked;
};

const PROXY_PAGE =
  '<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>';

const page = (status: number) =>
  new Response(PROXY_PAGE, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });

const workspaces = (answer: Response) => {
  answering(answer);
  return listMemberWorkspaces({ client: checkedClient(), throwOnError: true });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the API client', () => {
  it('names the web app as the client, keeping the JSON default', () => {
    const headers = mergeHeaders(client.getConfig().headers);

    expect(headers.get('Spotlight-Client')).toBe('web');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('reads a JSON answer as data', async () => {
    const { data } = await workspaces(
      Response.json([{ id: 'ws_1', name: 'Acme', slug: 'acme' }]),
    );

    expect(data).toEqual([{ id: 'ws_1', name: 'Acme', slug: 'acme' }]);
  });

  it('takes a gateway’s HTML 502 page as the control plane not answering', async () => {
    const thrown = await workspaces(page(502)).catch((error: unknown) => error);

    expect(failureMessage(thrown)).toBe(
      'Network error. The control plane didn’t respond.',
    );
  });

  it('keeps the server’s own words in a plain-text refusal', async () => {
    const thrown = await workspaces(
      new Response('The workspace slug is taken.', {
        status: 409,
        headers: { 'Content-Type': 'text/plain' },
      }),
    ).catch((error: unknown) => error);

    expect(thrown).not.toBeInstanceOf(UnreadableAnswer);
    expect(failureMessage(thrown)).toBe('The workspace slug is taken.');
  });

  it('never takes an HTML page answered with 200 as data', async () => {
    const thrown = await workspaces(page(200)).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(UnreadableAnswer);
    expect(failureMessage(thrown)).not.toContain('<html');
  });

  it('never takes plain text, or a body without a type, as data', async () => {
    await expect(
      workspaces(
        new Response('upstream connect error', {
          headers: { 'Content-Type': 'text/plain' },
        }),
      ),
    ).rejects.toBeInstanceOf(UnreadableAnswer);

    await expect(
      workspaces(
        new Response(new TextEncoder().encode('oops'), { status: 200 }),
      ),
    ).rejects.toBeInstanceOf(UnreadableAnswer);
  });

  it('takes a body labelled JSON that does not parse as unreadable', async () => {
    await expect(
      workspaces(
        new Response(PROXY_PAGE, {
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    ).rejects.toBeInstanceOf(UnreadableAnswer);
  });

  it('keeps an empty answer', async () => {
    await expect(
      workspaces(new Response(null, { status: 204 })),
    ).resolves.toBeDefined();
  });

  it('keeps the control plane’s own JSON refusal', async () => {
    const thrown = await workspaces(
      Response.json(
        { status: 403, detail: 'You are not a member of acme.' },
        { status: 403 },
      ),
    ).catch((error: unknown) => error);

    expect(failureMessage(thrown)).toBe('You are not a member of acme.');
  });
});
