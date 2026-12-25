import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { InvalidRunOutcomeError } from '@runs/domain/exceptions/invalid-run-outcome.error';
import {
  RUN_COMPLETION_OUTCOMES,
  RunCompletion,
} from '@runs/domain/value-objects/run-completion.vo';
import { describe, expect, it } from 'vitest';

const SHARED = join(
  __dirname,
  '../../../../../../data-plane/protocol/testdata/completion.json',
);

interface SharedCompletion {
  readonly completion: {
    readonly outcome?: string;
    readonly exitCode: number;
    readonly message?: string;
    readonly handover?: object;
    readonly sessionId?: string;
    readonly heads?: readonly object[];
  };
  readonly valid: boolean;
}

interface SharedCompletions {
  readonly outcomes: readonly string[];
  readonly completions: readonly SharedCompletion[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isSharedCompletion = (value: unknown): value is SharedCompletion =>
  isRecord(value) &&
  typeof value.valid === 'boolean' &&
  isRecord(value.completion) &&
  typeof value.completion.exitCode === 'number' &&
  ['string', 'undefined'].includes(typeof value.completion.outcome);

const isSharedCompletions = (value: unknown): value is SharedCompletions =>
  isRecord(value) &&
  Array.isArray(value.outcomes) &&
  value.outcomes.every((each) => typeof each === 'string') &&
  Array.isArray(value.completions) &&
  value.completions.every(isSharedCompletion);

const shared = (): SharedCompletions => {
  const parsed: unknown = JSON.parse(readFileSync(SHARED, 'utf8'));

  if (!isSharedCompletions(parsed)) {
    throw new Error(`${SHARED} does not list the completions`);
  }

  return parsed;
};

const accepted = (completion: SharedCompletion['completion']): boolean => {
  try {
    RunCompletion.of(completion);
    return true;
  } catch (error) {
    if (error instanceof InvalidRunOutcomeError) {
      return false;
    }
    throw error;
  }
};

describe('a run completion', () => {
  it('has the outcomes the runner lists, in its order', () => {
    expect(RUN_COMPLETION_OUTCOMES).toEqual(shared().outcomes);
  });

  it.each(shared().completions)(
    'accepts $completion only when the runner does',
    ({ completion, valid }) => {
      expect(accepted(completion)).toBe(valid);
    },
  );

  it('ends the turn as the outcome says', () => {
    expect(
      RunCompletion.of({ outcome: 'ended', exitCode: 0 }).turnOutcome(),
    ).toMatchObject({ failure: null, stopped: false });
    expect(
      RunCompletion.of({
        outcome: 'failed',
        exitCode: 2,
        message: 'boom',
      }).turnOutcome(),
    ).toMatchObject({ failure: { code: 'exited' }, detail: 'boom' });
    expect(
      RunCompletion.of({ outcome: 'setup-failed', exitCode: -1 }).turnOutcome(),
    ).toMatchObject({ failure: { code: 'unprepared' } });
    expect(
      RunCompletion.of({ outcome: 'stopped', exitCode: 130 }).turnOutcome(),
    ).toMatchObject({ failure: null, stopped: true });
  });

  it('ends a failed turn its runner’s usage limit stopped as usage-limited, and only a failed one (R10-36)', () => {
    const turnOf = (outcome: string, exitCode: number) =>
      RunCompletion.of({
        outcome,
        exitCode,
        message: 'usage limit reached',
        usageLimited: true,
      }).turnOutcome().failure?.code;

    expect(turnOf('failed', 1)).toBe('usage-limited');
    expect(turnOf('setup-failed', -1)).toBe('unprepared');
  });

  it('ends a turn whose credential the provider rejected as such, and one whose secrets the operator allows no more as that, with the words of the harness', () => {
    const completion = RunCompletion.of({
      outcome: 'failed',
      exitCode: 1,
      message: 'Failed to authenticate',
      credentialRejected: true,
    });

    expect(completion.mayLackItsSecrets).toBe(true);
    expect(completion.turnOutcome().failure?.code).toBe('credential-rejected');
    expect(completion.turnOutcome(true)).toMatchObject({
      failure: { code: 'secrets-not-allowed' },
      detail: 'Failed to authenticate',
    });
    expect(
      RunCompletion.of({
        outcome: 'setup-failed',
        exitCode: -1,
        message: 'Failed to authenticate',
        credentialRejected: true,
      }).mayLackItsSecrets,
    ).toBe(false);
  });

  it('leaves a timed-out run to its lease rather than ending a turn', () => {
    const completion = RunCompletion.of({ outcome: 'timed-out', exitCode: -1 });

    expect(completion.timedOut).toBe(true);
    expect(() => completion.turnOutcome()).toThrow(InvalidRunOutcomeError);
  });

  it('takes a turn that egress turned away for one without its secrets only when its runner may use them no more', () => {
    const completion = RunCompletion.of({
      outcome: 'failed',
      exitCode: 1,
      message: 'API Error: 407 Egress does not know this sandbox.',
      refusedByEgress: true,
    });

    expect(completion.mayLackItsSecrets).toBe(true);
    expect(completion.turnOutcome(true)).toMatchObject({
      failure: { code: 'secrets-not-allowed' },
    });
    expect(completion.turnOutcome(false)).toMatchObject({
      failure: { code: 'exited' },
    });
  });
});
