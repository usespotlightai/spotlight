import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { JudgeSettings } from '@work/domain/value-objects/judge-settings.vo';
import { describe, expect, it } from 'vitest';

const settings = {
  claims: ['It retries the upload.'],
  passThreshold: 1,
  rubricVersion: 'v1',
};

describe('JudgeSettings', () => {
  it('holds claims with a pass threshold', () => {
    expect(JudgeSettings.of(settings).passThreshold).toBe(1);
  });

  it('refuses a judge with nothing to judge by', () => {
    expect(() => JudgeSettings.of({ ...settings, claims: [] })).toThrow(
      InconsistentStateError,
    );
  });

  it('refuses a pass threshold not above 0 and up to 1', () => {
    expect(() => JudgeSettings.of({ ...settings, passThreshold: 2 })).toThrow(
      InconsistentStateError,
    );
    expect(() => JudgeSettings.of({ ...settings, passThreshold: 0 })).toThrow(
      InconsistentStateError,
    );
  });

  it('is equal to settings with the same criteria', () => {
    expect(
      JudgeSettings.of(settings).equals(JudgeSettings.of({ ...settings })),
    ).toBe(true);
    expect(
      JudgeSettings.of(settings).equals(
        JudgeSettings.of({ ...settings, rubricVersion: 'v2' }),
      ),
    ).toBe(false);
  });
});
