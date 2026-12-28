import { mayBeReadElsewhere } from '@platform/hcl/hcl-readers';
import { describe, expect, it } from 'vitest';

const LINK = 'core/shared';

const reads = (text: string) =>
  mayBeReadElsewhere({
    target: 'core/prompts/build.md',
    isMade: false,
    own: { path: 'core/main.tf', start: 0, end: 0 },
    files: [{ path: 'core/main.tf', content: `a = file("${text}")\n` }],
    repository: [
      { path: 'core/main.tf', isLink: false },
      { path: LINK, isLink: true },
    ],
  });

describe('mayBeReadElsewhere', () => {
  it('follows a path through a link, also behind spaces that a ~ takes away', async () => {
    // oxlint-disable no-template-curly-in-string -- Terraform expressions
    expect(await reads('${path.module}/shared/x.md')).toBe(true);
    expect(await reads('${path.module ~} /shared/x.md')).toBe(true);
    expect(await reads('${path.module}/other/x.md')).toBe(false);
    expect(await reads('${path.module ~} /other/x.md')).toBe(false);
    // oxlint-enable no-template-curly-in-string
  });
});
