import {
  changeShapeOf,
  inapplicableClaimsOf,
} from '@replays/domain/services/claim-applicability';
import type { AcceptedChange } from '@replays/domain/services/judge-evidence';
import {
  ADDS_TESTS_CLAIM,
  ADDS_TESTS_CLAIM_BEFORE,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { describe, expect, it } from 'vitest';

const changeOf = (...paths: string[]): AcceptedChange => ({
  source: 'pull-request',
  hunks: paths.map((path) => ({
    id: `${path}#1`,
    path,
    header: '@@ -1 +1 @@',
    lines: ['+x'],
  })),
});

const CLAIMS = [
  'The change does what the spec describes.',
  ADDS_TESTS_CLAIM_BEFORE,
  ADDS_TESTS_CLAIM,
];

describe('changeShapeOf', () => {
  it('tells docs, tests and code apart by path', () => {
    expect(changeShapeOf([])).toBe('no-change');
    expect(
      changeShapeOf(['README.md', 'qa/SPEC.md', 'docs/guide/setup.mdx']),
    ).toBe('docs-only');
    expect(
      changeShapeOf([
        'README.md',
        'cli/test/e2e.ts',
        'api/src/queue.test.ts',
        'runner/queue_test.go',
        'tools/test_queue.py',
      ]),
    ).toBe('tests-only');
    expect(changeShapeOf(['api/test/queue.test.ts', 'api/src/queue.ts'])).toBe(
      'code',
    );
    expect(changeShapeOf(['requirements.txt'])).toBe('code');
    expect(changeShapeOf(['tools/docs/render.ts'])).toBe('code');
    expect(changeShapeOf(['src/notice.lifecycle.ts', 'LICENSE'])).toBe('code');
    expect(changeShapeOf(['api/specs/queue.ts'])).toBe('code');
    expect(changeShapeOf(['README.md', 'api/fixtures/seed.json'])).toBe('code');
  });
});

describe('inapplicableClaimsOf', () => {
  it('settles that the tests claim, in either wording, does not apply to a change people accepted with no code of its own', () => {
    const docsOnly = inapplicableClaimsOf(CLAIMS, changeOf('SPEC.md'));

    expect(docsOnly.map((each) => each.index)).toEqual([1, 2]);
    expect(docsOnly.map((each) => each.reason)).toEqual([
      expect.stringMatching(/only docs/),
      expect.stringMatching(/only docs/),
    ]);
    expect(
      inapplicableClaimsOf(
        CLAIMS,
        changeOf('README.md', 'cli/test/e2e.test.ts'),
      ).map((each) => each.reason),
    ).toEqual([
      expect.stringMatching(/only tests/),
      expect.stringMatching(/only tests/),
    ]);
    expect(
      inapplicableClaimsOf(CLAIMS, {
        source: 'accepted-handover',
        handover: { note: 'Already on main.', to: { kind: 'onward' } },
      }).map((each) => each.index),
    ).toEqual([1, 2]);
  });

  it('leaves every claim to the judge where the accepted change has code, and any claim the team worded otherwise', () => {
    expect(inapplicableClaimsOf(CLAIMS, changeOf('api/src/queue.ts'))).toEqual(
      [],
    );
    expect(
      inapplicableClaimsOf(
        ['The change has tests that fail without it.'],
        changeOf('README.md'),
      ),
    ).toEqual([]);
  });
});
