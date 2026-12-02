import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PinnedTerraformProvider } from '@configuration/infrastructure/terraform/pinned-terraform-provider';
import { Release } from '@shared-kernel/domain/value-objects/release.vo';
import { describe, expect, it } from 'vitest';

const PIN = readFileSync(join(__dirname, 'provider.tf'), 'utf8');

describe('PinnedTerraformProvider', () => {
  // rc.13 made a station's judge replay-only, with no `sample` or `minAgreement`.
  // The export writes judges that way, and rc.11 and rc.12 refuse to plan them.
  it('requires the release that provider.tf pins, at least the one that reads the export', () => {
    const provider = new PinnedTerraformProvider();

    expect(provider.source).toBe('usespotlightai/spotlight');
    expect(PIN).toContain(`version = "${provider.version}"`);
    expect(
      Release.of(`v${provider.version}`).isOlderThan(
        Release.of('v0.1.0-rc.13'),
      ),
    ).toBe(false);
  });

  it('refuses a pin with no version', () => {
    expect(
      () =>
        new PinnedTerraformProvider(
          'terraform {\n  required_providers {\n    spotlight = {\n      source = "usespotlightai/spotlight"\n    }\n  }\n}\n',
        ),
    ).toThrow(/has no version/);
  });
});
