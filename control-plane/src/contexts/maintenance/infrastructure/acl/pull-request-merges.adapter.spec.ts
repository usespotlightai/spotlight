import type { PullRequestSummaryDto } from '@github/application/ports/pull-request-summaries.port';
import { PullRequestMerges } from '@maintenance/infrastructure/acl/pull-request-merges.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const MERGED = 'https://github.com/acme/api/pull/162';
const OPEN = 'https://github.com/acme/api/pull/170';
const AT = new Date('2026-12-02T03:34:50.000Z');

describe('when pull requests merged', () => {
  it('gives the time of each that merged, and leaves out the others', async () => {
    const merges = new PullRequestMerges({
      of: async () => [
        partial<PullRequestSummaryDto>({ url: MERGED, mergedAt: AT }),
        partial<PullRequestSummaryDto>({ url: OPEN, mergedAt: null }),
      ],
    });

    expect(
      await merges.mergedAt(
        WorkspaceId.of('ws_1'),
        [MERGED, OPEN].map((each) => PullRequestUrl.of(each)),
      ),
    ).toEqual(new Map([[MERGED, AT]]));
  });
});
