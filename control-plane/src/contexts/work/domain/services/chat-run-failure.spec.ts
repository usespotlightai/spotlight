import { ChatRunFailure } from '@work/domain/services/chat-run-failure';
import { RunResult } from '@work/domain/value-objects/run-result.vo';
import { describe, expect, it } from 'vitest';

describe('ChatRunFailure', () => {
  it('tells the person to fix a credential the model provider kept rejecting, not the harness’s own words (R11-P3-14)', () => {
    expect(
      ChatRunFailure.of(
        RunResult.of({
          exitCode: 1,
          failure: 'credential-rejected',
          message: 'API Error: 401 Invalid bearer token',
          stopped: false,
        }),
      )?.value,
    ).toBe(
      'The model provider kept rejecting the runner’s credential; fix it, then send again.',
    );
  });
});
