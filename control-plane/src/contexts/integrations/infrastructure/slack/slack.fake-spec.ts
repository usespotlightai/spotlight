import type { SlackAddresses } from '@integrations/infrastructure/slack/slack-manifest';

export const SLACK_ADDRESSES: SlackAddresses = {
  events: 'https://spotlight.example/api/webhooks/slackagents',
  callback: 'https://spotlight.example/api/integrations/oauth/callback/slack',
  app: 'https://spotlight.example',
};

export interface SlackCall {
  readonly method: string;
  readonly authorization: string | null;
  readonly form: Readonly<Record<string, string>>;
  readonly files: readonly File[];
}

type Answer = Readonly<Record<string, unknown>>;

/** Stands in for Slack at the one place where Spotlight reaches it: its HTTP API. */
export class FakeSlack {
  readonly calls: SlackCall[] = [];

  readonly answers = new Map<string, Answer | Response>();

  // By cursor, for a method that answers in pages.
  readonly pages = new Map<string, Readonly<Record<string, Answer>>>();

  #apps = 0;

  readonly fetch: typeof globalThis.fetch = async (to, init) => {
    const url = new URL(
      to instanceof Request ? to.url : to instanceof URL ? to.href : to,
    );
    const method = url.pathname.replace('/api/', '');
    const headers = new Headers(init?.headers);
    const sent = init?.body;
    const fields =
      sent instanceof FormData
        ? [...sent]
        : [
            ...new URLSearchParams(
              typeof sent === 'string' || sent instanceof URLSearchParams
                ? sent
                : '',
            ),
          ];
    const form = Object.fromEntries(
      fields.map(([name, value]) => [
        name,
        typeof value === 'string' ? value : value.name,
      ]),
    );

    this.calls.push({
      method,
      authorization: headers.get('authorization'),
      form,
      files: fields.flatMap(([, value]) =>
        typeof value === 'string' ? [] : [value],
      ),
    });

    const answer =
      this.answers.get(method) ??
      this.pages.get(method)?.[form['cursor'] ?? ''] ??
      this.usual(method, form, headers.get('authorization') ?? '');

    return answer instanceof Response ? answer.clone() : Response.json(answer);
  };

  called(method: string): readonly SlackCall[] {
    return this.calls.filter((each) => each.method === method);
  }

  lastCalled(method: string): SlackCall | null {
    return [...this.called(method)].pop() ?? null;
  }

  private usual(
    method: string,
    form: Readonly<Record<string, string>>,
    authorization: string,
  ): Answer {
    switch (method) {
      case 'apps.manifest.create': {
        this.#apps += 1;

        return {
          ok: true,
          app_id: `A${this.#apps}APP`,
          credentials: {
            client_id: `client-${this.#apps}`,
            client_secret: `client-secret-${this.#apps}`,
            signing_secret: `signing-secret-${this.#apps}`,
          },
        };
      }
      case 'apps.managedInstall':
        return {
          ok: true,
          api_access_tokens: { bot_access_token: `xoxb-${form['app_id']}` },
        };
      case 'auth.test':
        return { ok: true, user_id: `U${authorization.split('xoxb-')[1]}` };
      case 'oauth.v2.access':
        return {
          ok: true,
          team: { id: 'T1', name: 'Acme' },
          authed_user: { access_token: 'xoxp-manager' },
        };
      case 'users.info':
        return {
          ok: true,
          user: {
            id: form['user'],
            team_id: 'T1',
            name: form['user'],
            profile: {
              display_name: 'Ada',
              email: 'ada@example.com',
            },
          },
        };
      default:
        return { ok: true };
    }
  }
}
