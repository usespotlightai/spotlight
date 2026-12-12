import { randomBytes } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';

/**
 * The agent API a runner serves its sandbox, as the `spotlight` CLI calls it (data-plane `protocol` paths), served on
 * this machine for one session at a time. A path the session has no answer for is refused, as a sandbox refuses an
 * effect it blocks.
 */
export interface Answer {
  readonly status: number;
  readonly body: unknown;
}

type AgentRoute = (body: unknown) => Promise<Answer>;

export type AgentRoutes = Readonly<Partial<Record<string, AgentRoute>>>;

const NOT_HERE: Answer = {
  status: 404,
  body: 'This semi-live session does not serve that call.',
};

const bodyOf = (request: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    let read = '';

    request.on('data', (chunk: Buffer) => {
      read += chunk.toString('utf8');
    });
    request.on('error', reject);
    request.on('end', () => {
      try {
        resolve(read.trim() === '' ? null : JSON.parse(read));
      } catch {
        resolve(read);
      }
    });
  });

const send = (response: ServerResponse, answer: Answer): void => {
  const text =
    typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);

  response.writeHead(answer.status, {
    'Content-Type':
      typeof answer.body === 'string' ? 'text/plain' : 'application/json',
  });
  response.end(text);
};

export class LocalAgentApi {
  readonly token = randomBytes(24).toString('hex');

  private routes: AgentRoutes = {};

  private constructor(private readonly server: Server) {}

  static async open(): Promise<LocalAgentApi> {
    const server = createServer();
    const api = new LocalAgentApi(server);

    server.on('request', (request, response) => {
      void api.answer(request, response);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    return api;
  }

  get url(): string {
    const address = this.server.address();

    if (address === null || typeof address === 'string') {
      throw new Error('the agent API is not listening on a port');
    }

    return `http://127.0.0.1:${address.port}`;
  }

  /** Serves these routes, by path, until the next session's replace them. */
  serve(routes: AgentRoutes): void {
    this.routes = routes;
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
    });
  }

  private async answer(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (request.headers.authorization !== `Bearer ${this.token}`) {
      send(response, { status: 401, body: 'unknown token' });
      return;
    }

    const path = new URL(request.url ?? '/', this.url).pathname;
    const route = this.routes[path];

    try {
      send(
        response,
        route === undefined ? NOT_HERE : await route(await bodyOf(request)),
      );
    } catch (error) {
      send(response, {
        status: 500,
        body: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
