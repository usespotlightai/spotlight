import { isGitHubUnanswered } from '@github/application/contracts/github-unanswered.contract';
import { GITHUB_UNANSWERED } from '@runs/application/contracts/github-unanswered-fetch.contract';
import type { GitAnswerDto } from '@work/application/dto/git-call.dto';

const BAD_GATEWAY = 502;

async function* said(text: string): AsyncIterable<Uint8Array> {
  yield new TextEncoder().encode(text);
}

/** Git prints a plain-text error body as `remote: …`, so a run's fetch says GitHub sent no answer, not only a 502 (R11-P1-94). */
export const unansweredAnswerFor = (error: unknown): GitAnswerDto => {
  if (!isGitHubUnanswered(error)) {
    throw error;
  }

  return {
    status: BAD_GATEWAY,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: said(`${GITHUB_UNANSWERED}\n`),
  };
};
