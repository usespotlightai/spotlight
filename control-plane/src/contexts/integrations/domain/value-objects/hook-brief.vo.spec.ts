import {
  BRIEF_LIMIT,
  HookBrief,
} from '@integrations/domain/value-objects/hook-brief.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import {
  SKIP_REASON_LIMIT,
  SkippedHook,
} from '@integrations/domain/value-objects/skipped-hook.vo';
import { describe, expect, it } from 'vitest';

const HOOK = HookKey.of('failing-test');

describe('HookBrief', () => {
  it('keeps a brief within the limit as written', () => {
    expect(HookBrief.from(HOOK, '  Read the failing test.  ')?.text).toBe(
      'Read the failing test.',
    );
  });

  it('cuts a long brief and says so', () => {
    const text = HookBrief.from(HOOK, 'a'.repeat(BRIEF_LIMIT + 10))?.text;

    expect(text).toHaveLength(BRIEF_LIMIT);
    expect(text).toMatch(
      new RegExp(`^a+\\n\\n\\(Cut to fit ${BRIEF_LIMIT} characters\\.\\)$`),
    );
  });
});

describe('SkippedHook', () => {
  it('cuts a long reason and says so', () => {
    const skipped = SkippedHook.of(HOOK, 'b'.repeat(SKIP_REASON_LIMIT + 1));

    expect(skipped.because).toHaveLength(SKIP_REASON_LIMIT);
    expect(skipped.because).toMatch(
      new RegExp(
        `^b+\\n\\n\\(Cut to fit ${SKIP_REASON_LIMIT} characters\\.\\)$`,
      ),
    );
  });
});
