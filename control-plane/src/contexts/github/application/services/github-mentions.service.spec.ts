import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import { GitHubMentions } from '@github/application/services/github-mentions.service';
import { describe, expect, it } from 'vitest';

const DELIVERY = { headers: {}, body: {}, raw: null };

const COMMENT: GitHubComment = {
  on: 'issue',
  url: 'https://github.com/acme/api/issues/3',
  repository: 'acme/api',
  title: 'Retries fail',
  description: null,
  body: '@spotlight ask Juno why',
  path: null,
  from: null,
  to: null,
  accountId: '42',
  byBot: false,
};

const reading = (comment: GitHubComment | null) =>
  new GitHubMentions(
    { commentIn: () => comment },
    { slug: async () => 'spotlight-acme' },
  ).mentionIn(DELIVERY);

describe('GitHubMentions', () => {
  it('reads a comment to Spotlight without its name', async () => {
    expect(await reading(COMMENT)).toEqual({
      ...COMMENT,
      body: 'ask Juno why',
    });
  });

  it('leaves what is not for Spotlight, and what a bot wrote', async () => {
    expect(await reading(null)).toBeNull();
    expect(await reading({ ...COMMENT, body: '@ada why?' })).toBeNull();
    expect(await reading({ ...COMMENT, byBot: true })).toBeNull();
  });
});
