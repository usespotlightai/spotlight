import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Plugin } from 'vite';

// The proxy sends /api to the control plane. While the control plane is
// down, its route is gone and /api reaches this server, whose page fallback
// would answer with the app's page and a 200: clients read that as an answer
// (QA R5-37). The web image's nginx.conf does the same in production.
const API_PATH = /^\/api(\/|\?|$)/;

export const UNAVAILABLE_BODY = JSON.stringify({
  code: 'API_UNAVAILABLE',
  message: 'Spotlight cannot reach its server right now. Try again shortly.',
});

export const answerApiUnavailable = (
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
): void => {
  if (!API_PATH.test(request.url ?? '')) {
    next();
    return;
  }

  response.statusCode = 503;
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Retry-After', '5');
  response.end(UNAVAILABLE_BODY);
};

export const apiUnavailable = (): Plugin => ({
  name: 'spotlight:api-unavailable',
  configureServer: (server) => {
    server.middlewares.use(answerApiUnavailable);
  },
  configurePreviewServer: (server) => {
    server.middlewares.use(answerApiUnavailable);
  },
});
