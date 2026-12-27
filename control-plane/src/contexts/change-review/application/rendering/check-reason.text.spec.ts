import { checkReasonText } from '@change-review/application/rendering/check-reason.text';
import type { UncheckedFiles } from '@change-review/domain/services/unchecked-files';
import { describe, expect, it } from 'vitest';

const ALL_CHECKED: UncheckedFiles = { contents: [], submodules: [] };

const checked = { status: 'checked', skip: null } as const;

describe('checkReasonText', () => {
  it('says the finished change fails the check', () => {
    expect(
      checkReasonText({
        ...checked,
        wholeFailed: true,
        unchecked: ALL_CHECKED,
      }),
    ).toBe(
      'The finished change fails the check. Spotlight didn’t check its layers one by one.',
    );
  });

  it('says why a runner could not check it, in its own words', () => {
    expect(
      checkReasonText({
        status: 'skipped',
        unchecked: ALL_CHECKED,
        skip: {
          code: 'setup-failed',
          detail: 'npm ci: no network',
          attempts: null,
        },
        wholeFailed: false,
      }),
    ).toBe(
      'The setup of the checkout failed before the check ran.\n\nnpm ci: no network',
    );
  });

  it('blames nobody in particular where no runner ever claimed it', () => {
    expect(
      checkReasonText({
        status: 'skipped',
        unchecked: ALL_CHECKED,
        skip: { code: 'queue-timeout', detail: null, attempts: null },
        wholeFailed: false,
      }),
    ).toBe('No runner checked the layers in time.');
  });

  it('says how often provisioning a runner failed, and the last failure', () => {
    expect(
      checkReasonText({
        status: 'skipped',
        unchecked: ALL_CHECKED,
        skip: {
          code: 'provision-failed',
          detail: 'quota exceeded',
          attempts: 3,
        },
        wholeFailed: false,
      }),
    ).toBe(
      'Spotlight couldn’t provision a runner to check the layers.\n\nAttempts: 3\nLast failure: quota exceeded',
    );
  });

  it('says that a removed secret value keeps the layers from being checked', () => {
    expect(
      checkReasonText({
        status: 'skipped',
        unchecked: ALL_CHECKED,
        skip: { code: 'secret-redacted', detail: null, attempts: null },
        wholeFailed: false,
      }),
    ).toBe(
      'The change contains a secret value, which Spotlight removed. The layers can’t be checked without it.',
    );
  });

  it('says nothing about a check that passed', () => {
    expect(
      checkReasonText({
        ...checked,
        wholeFailed: false,
        unchecked: ALL_CHECKED,
      }),
    ).toBeNull();
  });

  it('names what a check ran without, whether it passed or failed', () => {
    const unchecked = { contents: ['a.png', 'b.png'], submodules: ['vendor'] };
    const without =
      'The check ran without the new content of: a.png, b.png. Spotlight leaves out a binary file that holds a secret or is too large to send.\n\n' +
      'The check ran without these submodules: vendor. A check does not fetch submodules.';

    expect(checkReasonText({ ...checked, wholeFailed: false, unchecked })).toBe(
      without,
    );
    expect(
      checkReasonText({
        ...checked,
        wholeFailed: true,
        unchecked: { contents: [], submodules: ['vendor'] },
      }),
    ).toBe(
      'The finished change fails the check. Spotlight didn’t check its layers one by one.\n\n' +
        'The check ran without these submodules: vendor. A check does not fetch submodules.',
    );
  });

  it('names at most ten files', () => {
    const contents = Array.from({ length: 12 }, (_, at) => `${at}.png`);

    expect(
      checkReasonText({
        ...checked,
        wholeFailed: false,
        unchecked: { contents, submodules: [] },
      }),
    ).toContain('8.png, 9.png and 2 more.');
  });

  it('says nothing of what it lacks before it has run', () => {
    expect(
      checkReasonText({
        status: 'waiting',
        skip: null,
        wholeFailed: false,
        unchecked: { contents: ['a.png'], submodules: [] },
      }),
    ).toBeNull();
  });
});
