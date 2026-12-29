import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import { describe, expect, it } from 'vitest';

describe('ApprovalIntent', () => {
  it('keeps the intent of the agent as one line that completes a sentence', () => {
    expect(
      ApprovalIntent.from(
        '  post the drain summary on ENG-412,\n publicly under the team’s name.  ',
      )?.value,
    ).toBe('post the drain summary on ENG-412, publicly under the team’s name');
  });

  it('keeps what the agent exclaimed, dropping only a closing full stop', () => {
    expect(ApprovalIntent.from('ship it now!')?.value).toBe('ship it now!');
  });

  it('never cuts a character in half', () => {
    const intent = ApprovalIntent.from(`${'a'.repeat(498)}🚀🚀🚀`)?.value ?? '';

    expect(Array.from(intent)).toHaveLength(500);
    expect(intent.endsWith('🚀…')).toBe(true);
    expect(() => encodeURIComponent(intent)).not.toThrow();
  });

  it('keeps nothing where the agent gave no intent', () => {
    expect(ApprovalIntent.from('  . ')).toBeNull();
    expect(ApprovalIntent.from(undefined)).toBeNull();
    expect(ApprovalIntent.from(42)).toBeNull();
  });

  it('cuts a long one short rather than rejecting the call', () => {
    const intent = ApprovalIntent.from('post '.repeat(120));

    expect(intent?.value).toHaveLength(500);
    expect(intent?.value.endsWith('…')).toBe(true);
  });

  it('leaves no space where the closing full stop was', () => {
    expect(ApprovalIntent.from('Deploy it .')?.value).toBe('Deploy it');
    expect(ApprovalIntent.from('Deploy it . . ')?.value).toBe('Deploy it');
  });

  it('reads an intent that ends in a space without that space', () => {
    expect(ApprovalIntent.rehydrate('Deploy it ').value).toBe('Deploy it');
  });

  it('refuses a stored intent that is empty or too long', () => {
    expect(() => ApprovalIntent.rehydrate('')).toThrow(InconsistentStateError);
    expect(() => ApprovalIntent.rehydrate('x'.repeat(501))).toThrow(
      InconsistentStateError,
    );
  });

  it('reads a long intent of full stops quickly', () => {
    expect(
      cpuMsOf(() => {
        expect(
          ApprovalIntent.from(`${'.'.repeat(100_000)}a`)?.value,
        ).toHaveLength(200);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
