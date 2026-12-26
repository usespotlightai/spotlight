// A pull request on GitHub that takes reviews, as Spotlight's own GitHub code calls it. Nothing leaves the process.
import { vi } from 'vitest';
import { z } from 'zod';

export const PULL_REQUEST = 'https://github.com/acme/web/pull/7';

const PULL = '/repos/acme/web/pulls/7';

const SENT = z.object({
  commit_id: z.string(),
  event: z.string(),
  body: z.string(),
  comments: z.array(z.object({ path: z.string(), line: z.number() })),
});

export interface ReviewOnGitHub {
  readonly event: string;
  readonly commit: string;
  readonly body: string;
  readonly onLines: number;
  // The head of the pull request when GitHub took the review.
  readonly head: string;
}

export type Trouble = 'unavailable' | 'cut off after taking it';

const answer = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

export class GitHubReviewsInMemory {
  readonly reviews: ReviewOnGitHub[] = [];
  readonly refused: string[] = [];
  private commits: string[];
  private trouble: Trouble | null = null;
  private racing: string | null = null;
  private listing: { status: number; pushes: string } | null = null;

  constructor(
    head: string,
    private readonly own = false,
  ) {
    this.commits = [head];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) =>
      this.answers(url.replace('https://api.github.com', ''), init),
    );
  }

  get head(): string {
    return this.commits[this.commits.length - 1] ?? '';
  }

  push(commit: string): void {
    this.commits = [...this.commits, commit];
  }

  // Takes every earlier commit out of the pull request.
  forcePush(commit: string): void {
    this.commits = [commit];
  }

  // The next review finds that this commit replaced all others since Spotlight read the head.
  forcePushBeforeTheNextReview(commit: string): void {
    this.racing = commit;
  }

  // Takes the next review, but refuses to list its comments, while somebody pushes.
  refusesToListComments(status: number, pushes: string): void {
    this.listing = { status, pushes };
  }

  nothingRaces(): void {
    this.racing = null;
  }

  // Fails its next answer to a review, until told that all is well.
  answersWith(trouble: Trouble | null): void {
    this.trouble = trouble;
  }

  private answers(path: string, init: RequestInit): Response {
    if (path === PULL) {
      return answer(200, { head: { sha: this.head } });
    }
    if (path.startsWith(`${PULL}/files`)) {
      return answer(200, [
        { filename: 'src/a.ts', patch: '@@ -0,0 +1,3 @@\n+one\n+two\n+three' },
      ]);
    }
    if (path.startsWith(`${PULL}/reviews/`) && this.listing) {
      this.push(this.listing.pushes);

      return answer(this.listing.status, { message: 'Gone' });
    }
    if (path === `${PULL}/reviews` && init.method === 'POST') {
      return this.takes(SENT.parse(JSON.parse(z.string().parse(init.body))));
    }

    return answer(200, []);
  }

  private takes(sent: z.infer<typeof SENT>): Response {
    const trouble = this.trouble;

    if (this.racing !== null) {
      this.forcePush(this.racing);
      this.racing = null;
    }

    if (trouble === 'unavailable') {
      return answer(502, { message: 'Server Error' });
    }
    if (!this.commits.includes(sent.commit_id)) {
      return this.refuses('The commit is not part of the pull request');
    }
    if (this.own && sent.event !== 'COMMENT') {
      return this.refuses('Can not approve your own pull request');
    }

    this.reviews.push({
      event: sent.event,
      commit: sent.commit_id,
      body: sent.body,
      onLines: sent.comments.length,
      head: this.head,
    });

    if (trouble === 'cut off after taking it') {
      throw new TypeError('fetch failed');
    }

    return answer(200, { id: 900 + this.reviews.length, html_url: 'r' });
  }

  private refuses(message: string): Response {
    this.refused.push(message);

    return answer(422, { message: 'Unprocessable Entity', errors: [message] });
  }
}
