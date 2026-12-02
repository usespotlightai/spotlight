import { describe, expect, it } from 'vitest';

import { changePhraseOf, configSummaryOf } from '@/lib/config-summary';
import type { ConfigChange } from '@/lib/station-config';

const change = (over: Partial<ConfigChange>): ConfigChange => ({
  part: 'model',
  name: null,
  kind: 'changed',
  was: null,
  now: null,
  ...over,
});

const DIGEST = 'a'.repeat(64);

describe('changePhraseOf', () => {
  it('names a short setting from what it was to what it is', () => {
    expect(changePhraseOf(change({ was: 'sonnet', now: 'opus' }))).toBe(
      'Model changed from sonnet to opus',
    );
  });

  it('names the runner image it changed to, with its digest shortened', () => {
    expect(
      changePhraseOf(
        change({
          part: 'image',
          was: 'ghcr.io/acme/runner:1.2',
          now: `ghcr.io/acme/runner:1.3@sha256:${DIGEST}`,
        }),
      ),
    ).toBe(
      'Image changed from ghcr.io/acme/runner:1.2 to ghcr.io/acme/runner:1.3@sha256:aaaaaaaaaaaa',
    );
  });

  it('names the value of a setting that was not set before', () => {
    expect(
      changePhraseOf(
        change({
          part: 'image',
          kind: 'added',
          now: 'ghcr.io/acme/runner:1.3',
        }),
      ),
    ).toBe('Image set to ghcr.io/acme/runner:1.3');
  });

  it('names the value of a setting that was removed', () => {
    expect(
      changePhraseOf(
        change({
          part: 'image',
          kind: 'removed',
          was: 'ghcr.io/acme/runner:1.2',
        }),
      ),
    ).toBe('Image ghcr.io/acme/runner:1.2 removed');
  });

  it('names a long or multi-line text without quoting it', () => {
    expect(
      changePhraseOf(
        change({
          part: 'prompt',
          was: 'Fix the bug.\nRun the tests.',
          now: 'Fix the bug.\nRun the tests twice.',
        }),
      ),
    ).toBe('Prompt changed');
    expect(
      changePhraseOf(change({ part: 'prompt', kind: 'added', now: 'x\ny' })),
    ).toBe('Prompt added');
  });

  it('names a skill or tool that was added or removed', () => {
    expect(
      changePhraseOf(
        change({ part: 'skill', name: 'our-migrations', kind: 'added' }),
      ),
    ).toBe('Skill our-migrations added');
    expect(
      changePhraseOf(
        change({ part: 'tool', name: 'grafana', kind: 'removed' }),
      ),
    ).toBe('Tool grafana removed');
  });

  it('says what changed inside a repository whose setup changed', () => {
    expect(
      changePhraseOf(
        change({ part: 'repository', name: 'acme/api', kind: 'changed' }),
      ),
    ).toBe('Repository acme/api: setup changed');
  });
});

describe('configSummaryOf', () => {
  it('puts every change of a config in one line', () => {
    expect(
      configSummaryOf([
        change({ part: 'prompt', was: 'a\nb', now: 'a\nc' }),
        change({ part: 'skill', name: 'grafana', kind: 'added' }),
      ]),
    ).toBe('Prompt changed; Skill grafana added');
  });
});
