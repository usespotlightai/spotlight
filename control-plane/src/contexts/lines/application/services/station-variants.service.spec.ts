import type {
  LineView,
  StationView,
} from '@lines/application/contracts/line-view.contract';
import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
import type {
  LinesPort,
  StationPreview,
} from '@lines/application/ports/lines.port';
import { StationVariants } from '@lines/application/services/station-variants.service';
import type { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationVariantRepository } from '@lines/domain/repositories/station-variant.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T09:00:00.000Z');
const LATER = new Date('2026-12-17T09:00:00.000Z');
const STATION = StationId.of('station_1');

const lineView = (canary = true): LineView =>
  partial<LineView>({
    id: 'line_1',
    workspaceId: 'ws_1',
    stations: [partial<StationView>({ id: 'station_1', key: 'build' })],
    maintenance: partial<LineView['maintenance']>({
      canary: partial<LineView['maintenance']['canary']>({
        enabled: canary,
        windowMilliseconds: 14 * 24 * 60 * 60_000,
      }),
    }),
  });

const inMemory = (): StationVariantRepository & {
  readonly rows: Map<string, StationVariant>;
} => {
  const rows = new Map<string, StationVariant>();

  return {
    rows,
    atStation: async (stationId) => rows.get(stationId.value) ?? null,
    add: async (variant) => {
      const known = rows.get(variant.stationId.value);

      if (known?.runsAt(variant.openedAt)) {
        return false;
      }
      rows.set(variant.stationId.value, variant);
      return true;
    },
    remove: async (variant) => {
      if (rows.get(variant.stationId.value)?.id === variant.id) {
        rows.delete(variant.stationId.value);
      }
    },
  };
};

const VALID: StationPreview = {
  ok: true,
  line: partial<LineView>({}),
  definition: partial<StationPreview & { ok: true }>({}).definition,
};

const variantsWith = (
  over: { line?: LineView; preview?: StationPreview; now?: Date } = {},
) => {
  const repository = inMemory();
  const line = over.line ?? lineView();
  let now = over.now ?? NOW;
  const lines = partial<LinesPort>({
    find: async () => line,
    findByStation: async () => line,
    preview: async () => over.preview ?? VALID,
  });

  return {
    variants: new StationVariants(
      repository,
      lines,
      {
        now: () => now,
        sleep: async () => {},
      },
      canaryTermsFor(),
    ),
    repository,
    passTo: (at: Date) => {
      now = at;
    },
  };
};

const opening = (id = 'canary_1', block: unknown = { key: 'build' }) => ({
  id,
  workspaceId: WorkspaceId.of('ws_1'),
  lineId: LineId.of('line_1'),
  stationId: STATION,
  block,
  share: 0.3,
  endsAt: LATER,
});

describe('StationVariants', () => {
  it('opens a variant on a station of a line whose canary is on, and gives it to work until it ends', async () => {
    const { variants, passTo } = variantsWith();

    expect(await variants.open(opening())).toEqual({ outcome: 'opened' });
    expect(await variants.at(STATION)).toMatchObject({
      id: 'canary_1',
      share: 0.3,
      block: { key: 'build' },
    });

    passTo(LATER);

    expect(await variants.at(STATION)).toBeNull();
  });

  it('runs one variant per station at a time, and opens the same one twice as once', async () => {
    const { variants } = variantsWith();

    await variants.open(opening());

    expect(await variants.open(opening())).toEqual({ outcome: 'opened' });
    expect(await variants.open(opening('canary_2'))).toMatchObject({
      outcome: 'refused',
      reason: 'station-has-variant',
    });
  });

  it('takes the place of a variant that ended, its own included', async () => {
    const { variants, passTo } = variantsWith();
    const later = { endsAt: new Date('2026-12-31T09:00:00.000Z') };

    await variants.open(opening());
    passTo(LATER);

    expect(await variants.open({ ...opening('canary_2'), ...later })).toEqual({
      outcome: 'opened',
    });
    expect((await variants.at(STATION))?.id).toBe('canary_2');

    passTo(later.endsAt);

    expect(
      await variants.open({
        ...opening('canary_2'),
        endsAt: new Date('2027-01-07T09:00:00.000Z'),
      }),
    ).toEqual({ outcome: 'opened' });
    expect(await variants.at(STATION)).not.toBeNull();
  });

  it('refuses a variant that runs longer than the line’s canary window', async () => {
    const { variants } = variantsWith();

    expect(
      await variants.open({
        ...opening(),
        endsAt: new Date('2026-12-18T09:00:00.000Z'),
      }),
    ).toMatchObject({ outcome: 'refused', reason: 'longer-than-window' });
  });

  it('refuses a variant while the line’s canary is off, and stops giving one once it is turned off', async () => {
    const off = variantsWith({ line: lineView(false) });

    expect(await off.variants.open(opening())).toMatchObject({
      outcome: 'refused',
      reason: 'canary-off',
    });

    const on = variantsWith();
    await on.variants.open(opening());
    const turnedOff = new StationVariants(
      on.repository,
      partial<LinesPort>({ findByStation: async () => lineView(false) }),
      { now: () => NOW, sleep: async () => {} },
      canaryTermsFor(),
    );

    expect(await turnedOff.at(STATION)).toBeNull();
  });

  it('refuses a block the line cannot compile, with its problems', async () => {
    const problem = ConfigurationProblem.of({
      path: '',
      at: FieldPath.of(['station', 'skills']),
      reason: 'names a skill the team does not have',
    });
    const { variants } = variantsWith({
      preview: { ok: false, problems: [problem] },
    });

    expect(await variants.open(opening())).toEqual({
      outcome: 'refused',
      reason: 'invalid-block',
      problems: [problem],
    });
    expect(
      await variants.open(opening('canary_1', 'not a block')),
    ).toMatchObject({ reason: 'invalid-block' });
  });

  it('refuses a share outside the range replays publishes for a canary, or an end that already passed', async () => {
    const { variants } = variantsWith();

    for (const share of [0, 0.1, 0.6, 0.99, 1]) {
      expect(await variants.open({ ...opening(), share })).toMatchObject({
        reason: 'invalid-terms',
      });
    }
    expect(await variants.open({ ...opening(), endsAt: NOW })).toMatchObject({
      reason: 'invalid-terms',
    });
  });

  it('refuses a station that is not on the line', async () => {
    const { variants } = variantsWith();

    expect(
      await variants.open({
        ...opening(),
        stationId: StationId.of('elsewhere'),
      }),
    ).toMatchObject({ outcome: 'refused', reason: 'no-station' });
  });

  it('closes only the variant it is asked to close', async () => {
    const { variants } = variantsWith();

    await variants.open(opening());
    await variants.close(STATION, 'canary_2');

    expect(await variants.at(STATION)).not.toBeNull();

    await variants.close(STATION, 'canary_1');

    expect(await variants.at(STATION)).toBeNull();
  });
});
