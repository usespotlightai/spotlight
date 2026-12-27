import type { RequestHandler } from 'msw';

import { api, json, noContent } from '@/mocks/http';
import { IN_SLACK, slackStore } from '@/mocks/world/slack';

export const slackHandlers: readonly RequestHandler[] = [
  api.get('/workspaces/:slug/slack', () => json(slackStore().connection)),

  api.post('/workspaces/:slug/slack/connect', () => {
    slackStore().connection = { ...slackStore().connection, ...IN_SLACK };

    return json({ url: globalThis.location.href });
  }),

  api.post('/workspaces/:slug/slack/agents/:agentId/install', () =>
    json({ installed: false, url: null }),
  ),

  api.delete('/workspaces/:slug/slack', () => {
    slackStore().connection = {
      ...slackStore().connection,
      status: 'disconnecting',
    };

    return noContent();
  }),
];
