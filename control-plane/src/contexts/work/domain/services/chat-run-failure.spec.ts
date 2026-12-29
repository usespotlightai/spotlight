import { ChatRunFailure } from '@work/domain/services/chat-run-failure';
import { RunResult } from '@work/domain/value-objects/run-result.vo';
import { describe, expect, it } from 'vitest';

describe('ChatRunFailure', () => {
  it('tells the person to fix a credential the model provider rejected, not the harness’s own words (R11-P3-14)', () => {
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
      'The model provider rejected the runner’s credential; fix it, then send again.',
    );
  });

  it('tells the person that the operator took away the permission to use secrets', () => {
    expect(
      ChatRunFailure.of(
        RunResult.of({
          exitCode: 1,
          failure: 'secrets-not-allowed',
          message: 'Failed to authenticate. API Error: 403',
          stopped: false,
        }),
      )?.value,
    ).toBe(
      'The operator of this deployment stopped letting the platform pool use secrets while the run was going on; send again to try again.',
    );
  });
});
