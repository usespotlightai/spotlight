import { z } from 'zod';

interface KeptComment {
  readonly id: number;
  body: string;
}

const ISSUE = /^\/repos\/(.+)\/issues\/(\d+)\/comments/;
const COMMENT = /^\/repos\/.+\/issues\/comments\/(\d+)$/;

interface GitHubComments {
  readonly fetch: (
    path: string,
    token: string,
    init?: RequestInit,
  ) => Promise<Response>;
  readonly on: (issue: string) => string[];
}

const SENT = z.object({ body: z.string() });

const bodyIn = (sent: string): string => SENT.parse(JSON.parse(sent)).body;

/** The comments of pull requests as GitHub keeps them, each request answered after `delay`. */
export const githubComments = (
  delay: () => Promise<void> = () => Promise.resolve(),
): GitHubComments => {
  const issues = new Map<string, KeptComment[]>();
  let last = 0;

  const commentsOn = (issue: string): KeptComment[] => {
    const kept = issues.get(issue) ?? [];
    issues.set(issue, kept);
    return kept;
  };

  const answered = (path: string, init: RequestInit): Response => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? bodyIn(init.body) : '';
    const id = Number(COMMENT.exec(path)?.[1]);
    const issue = ISSUE.exec(path);

    if (issue) {
      const kept = commentsOn(`${issue[1]}/pull/${issue[2]}`);

      if (method === 'POST') {
        last += 1;
        kept.push({ id: last, body });
        return new Response('{}', { status: 201 });
      }

      return new Response(
        JSON.stringify(
          kept.map((each) => ({ ...each, user: { type: 'Bot' } })),
        ),
        { status: 200 },
      );
    }

    const holder = [...issues.values()].find((each) =>
      each.some((comment) => comment.id === id),
    );

    if (!holder) {
      return new Response('{}', { status: 404 });
    }

    const at = holder.findIndex((comment) => comment.id === id);

    if (method === 'DELETE') {
      holder.splice(at, 1);
      return new Response(null, { status: 204 });
    }

    holder.splice(at, 1, { id, body });
    return new Response('{}', { status: 200 });
  };

  return {
    fetch: async (
      path: string,
      _token: string,
      init: RequestInit = {},
    ): Promise<Response> => {
      await delay();
      const response = answered(path, init);
      await delay();
      return response;
    },
    /** What the comments of `owner/name/pull/number` say, oldest first. */
    on: (issue: string): string[] =>
      commentsOn(issue).map((comment) => comment.body),
  };
};
