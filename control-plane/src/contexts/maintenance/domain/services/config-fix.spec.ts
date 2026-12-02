import {
  CONFIG_FIX_TAKES_EFFECT_WITHIN_MS,
  changesStationConfig,
  configFixOutcomeOf,
} from '@maintenance/domain/services/config-fix';
import { describe, expect, it } from 'vitest';

const SOURCE = {
  repository: 'usespotlightai/qa-tidepool',
  path: 'spotlight/line-core-delivery.tf',
};

describe('whether a merged fix changed the station config', () => {
  it('counts a file in the folder of the line’s Terraform, in its repository', () => {
    expect(
      changesStationConfig(SOURCE, [
        { repository: 'usespotlightai/qa-tidepool', path: 'src/app.ts' },
        {
          repository: 'UseSpotlightAI/qa-tidepool',
          path: 'spotlight/skills/core/tidepool-conventions/SKILL.md',
        },
      ]),
    ).toBe(true);
  });

  it('does not count the code, another repository, or a line without a Terraform source', () => {
    const code = [
      { repository: 'usespotlightai/qa-tidepool', path: 'AGENTS.md' },
      { repository: 'usespotlightai/qa-tidepool', path: 'spotlightx/a.md' },
      { repository: 'usespotlightai/other', path: 'spotlight/a.tf' },
    ];

    expect(changesStationConfig(SOURCE, code)).toBe(false);
    expect(
      changesStationConfig(null, [
        { repository: 'usespotlightai/qa-tidepool', path: 'spotlight/a.tf' },
      ]),
    ).toBe(false);
  });

  it('counts only a Terraform file when the Terraform is at the root of its repository', () => {
    const atRoot = { repository: 'acme/config', path: 'delivery.tf' };

    expect(
      changesStationConfig(atRoot, [
        { repository: 'acme/config', path: 'src/index.ts' },
      ]),
    ).toBe(false);
    expect(
      changesStationConfig(atRoot, [
        { repository: 'acme/config', path: 'teams/core.tf' },
      ]),
    ).toBe(true);
  });
});

describe('what the runs show of a config fix', () => {
  const MERGED = new Date('2026-12-01T00:00:00.000Z');
  const UP = new Date(MERGED.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS);
  const ran = (fingerprint: string | null, beganAt: Date) => ({
    beganAt,
    fingerprint,
  });
  const SOON = new Date(MERGED.getTime() + 60 * 60 * 1000);
  const LATE = new Date(UP.getTime() + 60 * 60 * 1000);

  it('is changed as soon as one run since the merge uses another config', () => {
    expect(
      configFixOutcomeOf(MERGED, {
        before: 'fp_old',
        since: [ran('fp_new', SOON), ran('fp_old', SOON)],
      }),
    ).toBe('changed');
  });

  it('is unknown without a config from before the merge', () => {
    expect(
      configFixOutcomeOf(MERGED, {
        before: null,
        since: [ran('fp_old', LATE)],
      }),
    ).toBe('unknown');
  });

  it('waits while no run that began once the time was up shows the config', () => {
    for (const since of [
      [],
      [ran('fp_old', SOON)],
      [ran('fp_old', new Date(UP.getTime() - 1))],
      [ran(null, LATE), ran('fp_old', SOON)],
    ]) {
      expect(configFixOutcomeOf(MERGED, { before: 'fp_old', since })).toBe(
        'waiting',
      );
    }
  });

  it('is unchanged once a run that began after the time was up still uses the old config', () => {
    expect(
      configFixOutcomeOf(MERGED, {
        before: 'fp_old',
        since: [ran('fp_old', UP), ran(null, SOON), ran('fp_old', SOON)],
      }),
    ).toBe('unchanged');
  });
});
