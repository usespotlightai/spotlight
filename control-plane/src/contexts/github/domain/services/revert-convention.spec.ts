import {
  revertReasonOf,
  revertTargetOf,
  sameRevertTarget,
} from '@github/domain/services/revert-convention';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const API = Repository.of('acme/api');

describe('revertTargetOf', () => {
  it('names the pull request GitHub’s revert button says it reverts', () => {
    expect(
      revertTargetOf({
        title: 'Revert "Retry failed uploads"',
        body: 'Reverts acme/api#7\n\nIt broke the nightly build.',
        repository: API,
      }),
    ).toEqual({ kind: 'number', number: 7 });
  });

  it('reads the reverted repository regardless of case', () => {
    expect(
      revertTargetOf({
        title: 'Undo',
        body: 'Reverts Acme/API#12',
        repository: API,
      }),
    ).toEqual({ kind: 'number', number: 12 });
  });

  it('falls back to the reverted title where the body names another repository', () => {
    expect(
      revertTargetOf({
        title: 'Revert "Retry failed uploads"',
        body: 'Reverts acme/web#7',
        repository: API,
      }),
    ).toEqual({ kind: 'title', title: 'Retry failed uploads' });
  });

  it('falls back to the reverted title where the body says nothing', () => {
    expect(
      revertTargetOf({
        title: 'Revert "Retry failed uploads"',
        body: null,
        repository: API,
      }),
    ).toEqual({ kind: 'title', title: 'Retry failed uploads' });
  });

  it('takes no ordinary pull request for a revert', () => {
    expect(
      revertTargetOf({
        title: 'Reverting to the old cache was a mistake',
        body: 'This reverts nothing; see acme/api#7',
        repository: API,
      }),
    ).toBeNull();
  });
});

describe('sameRevertTarget', () => {
  it('tells targets apart by what they name', () => {
    expect(
      sameRevertTarget(
        { kind: 'number', number: 7 },
        { kind: 'number', number: 7 },
      ),
    ).toBe(true);
    expect(
      sameRevertTarget(
        { kind: 'number', number: 7 },
        { kind: 'title', title: '7' },
      ),
    ).toBe(false);
    expect(sameRevertTarget(null, null)).toBe(true);
    expect(sameRevertTarget(null, { kind: 'number', number: 7 })).toBe(false);
  });
});

describe('revertReasonOf', () => {
  const reverting = (
    body: string | null,
    title = 'Revert "Raise the timeout"',
  ) => revertReasonOf({ title, body, repository: API });

  it('reads why, as the person wrote it below GitHub’s line of what it reverts', () => {
    expect(
      reverting(
        'Reverts acme/api#155\n\nRaising the timeout hides slow tests instead of fixing them.\n',
      ),
    ).toBe('Raising the timeout hides slow tests instead of fixing them.');
  });

  it('keeps a reason written above that line', () => {
    expect(
      reverting('It broke the nightly build.\r\nReverts acme/api#7', 'Undo'),
    ).toBe('It broke the nightly build.');
  });

  it('reads no reason where the description only says what it reverts, or nothing', () => {
    expect(reverting('Reverts acme/api#7')).toBeNull();
    expect(reverting('  \n')).toBeNull();
    expect(reverting(null)).toBeNull();
  });

  it('cuts a long reason, so a notice and the grouper get a short one', () => {
    const reason = reverting(`Reverts acme/api#7\n\n${'slow '.repeat(400)}`);

    expect(reason?.length).toBeLessThanOrEqual(1_000);
    expect(reason).toMatch(/^slow slow .* …$/);
  });

  it('reads no reason in the description of a pull request that reverts nothing', () => {
    expect(
      reverting('Retry failed uploads three times.', 'Retry failed uploads'),
    ).toBeNull();
  });
});
