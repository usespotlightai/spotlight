import {
  hookNamed,
  NOW,
  runtimeOf,
  TASK,
} from '@integrations/application/services/hook-firings.fake-spec';
import { hookMatching } from '@integrations/application/services/hook-matching';
import { pullRequestOpening } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { describe, expect, it } from 'vitest';

const matching = (
  condition: 'does-not-hold' | 'failed' | 'neither',
  hook: { readonly blocks: boolean; readonly when: string },
  complete: boolean,
  isFalseForAnyPaths = false,
) => {
  const written = hookNamed('guard', ['ask'], {
    ...hook,
    on: 'pull-request.opening',
  });

  const runtime = runtimeOf([written], () => condition);
  runtime.isFalseForAnyPaths.mockReturnValue(isFalseForAnyPaths);

  return hookMatching(runtime, written, {
    on: 'pull-request.opening',
    occurrence: HookOccurrenceKey.of('opening_7'),
    at: NOW,
    task: TASK,
    run: null,
    event: pullRequestOpening(['a.ts'], undefined, complete),
    firing: null,
  });
};

const ABOUT_PATHS = 'event.changed[1] == "db/1.sql"';

describe('hookMatching', () => {
  it.each([
    ['does-not-hold', 'holds', 'holds'],
    ['failed', 'holds', 'failed'],
    ['neither', 'holds', 'neither'],
  ] as const)(
    'asks where paths may be missing and the condition on them: %s',
    (condition, continuing, blocking) => {
      const asked = (blocks: boolean) =>
        matching(condition, { blocks, when: ABOUT_PATHS }, false);

      expect(asked(false)).toBe(continuing);
      expect(asked(true)).toBe(blocking);
    },
  );

  it('asks nobody where paths may be missing and the condition is false whatever they are', () => {
    expect(
      matching(
        'does-not-hold',
        { blocks: true, when: ABOUT_PATHS },
        false,
        true,
      ),
    ).toBe('does-not-hold');
  });

  it.each([
    ['all paths are there', ABOUT_PATHS, true],
    ['the condition reads no path', 'event.branch == "main"', false],
  ])(
    'stays in doubt only for a hook that blocks where %s',
    (_what, when, complete) => {
      expect(matching('failed', { blocks: true, when }, complete)).toBe(
        'failed',
      );
      expect(matching('failed', { blocks: false, when }, complete)).toBe(
        'does-not-hold',
      );
      expect(matching('does-not-hold', { blocks: true, when }, complete)).toBe(
        'does-not-hold',
      );
    },
  );
});
