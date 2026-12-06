import { AppGrants } from '@work/domain/value-objects/app-grants.vo';
import { describe, expect, it } from 'vitest';

describe('AppGrants', () => {
  it('lacks changing workflows only when the App may not', () => {
    expect(AppGrants.of({ workflows: false }).lacks('workflows')).toBe(true);
    expect(AppGrants.of({ workflows: true }).lacks('workflows')).toBe(false);
  });

  it('claims nothing is lacking when Spotlight could not read the grants', () => {
    expect(AppGrants.unread().lacks('workflows')).toBe(false);
  });

  it('equals grants that lack the same', () => {
    expect(
      AppGrants.of({ workflows: false }).equals(
        AppGrants.of({ workflows: false }),
      ),
    ).toBe(true);
    expect(AppGrants.of({ workflows: false }).equals(AppGrants.unread())).toBe(
      false,
    );
  });
});
