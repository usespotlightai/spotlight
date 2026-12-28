import { pullRequestOpening } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import {
  eventOfRecord,
  recordOfEvent,
} from '@integrations/infrastructure/hooks/hook-event-record';
import { describe, expect, it } from 'vitest';

const URL = 'https://github.com/acme/web/pull/7';

const about = (pullRequest: string | null) =>
  pullRequestOpening(['db/1.sql'], 'acme/web', true, pullRequest);

describe('the pull request in the record of pull-request.opening', () => {
  it.each([
    [null, ''],
    [URL, URL],
  ])('reads %s back from "%s"', (pullRequest, recorded) => {
    const record = recordOfEvent(about(pullRequest));

    expect(record.pullRequest).toBe(recorded);
    expect(eventOfRecord('pull-request.opening', record)).toEqual(
      about(pullRequest),
    );
  });

  it('is empty in a record from before hooks heard of later pushes', () => {
    const { pullRequest: _, ...older } = recordOfEvent(about(null));

    expect(eventOfRecord('pull-request.opening', older)).toEqual(about(null));
  });
});
