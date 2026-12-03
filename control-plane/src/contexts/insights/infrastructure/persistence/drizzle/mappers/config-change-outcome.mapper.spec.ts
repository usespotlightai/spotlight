import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import { CHANGE_MEASURES } from '@insights/domain/value-objects/change-measure';
import { toOutcome } from '@insights/infrastructure/persistence/drizzle/mappers/config-change-outcome.mapper';
import type { configChangeOutcome } from '@insights/infrastructure/persistence/drizzle/schemas/config-change-outcome.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof configChangeOutcome.$inferSelect;
type StoredMeasure = NonNullable<Row['measures']>[number];

const AT = new Date('2026-12-01T09:00:00.000Z');
const LATER = new Date('2026-12-08T09:00:00.000Z');

const MEASURES: StoredMeasure[] = CHANGE_MEASURES.map((measure) => ({
  measure,
  before: null,
  after: null,
  difference: null,
  verdict: null,
  uncompared: 'few-runs-before',
  currency: null,
  runsBefore: 0,
  runsAfter: 0,
  likeWithLike: true,
}));

const aRow = (over: Partial<Row> = {}): Row => ({
  id: 'outcome_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  lineId: 'line_1',
  stationId: 'station_1',
  fingerprintBefore: 'a'.repeat(64),
  fingerprintAfter: 'b'.repeat(64),
  firstRunId: 'run_1',
  tookEffectAt: AT,
  pullRequest: null,
  commitRepository: null,
  commitSha: null,
  lookups: 0,
  pending: false,
  jobAttempts: 0,
  jobDueAt: null,
  waitingSince: null,
  collected: OUTCOME_WINDOW_RUNS,
  closedAt: LATER,
  closedAs: 'closed',
  baseline: 'previous-config',
  remeasureAt: null,
  measures: MEASURES,
  version: 0,
  ...over,
});

describe('toOutcome', () => {
  it('reads a closed outcome', () => {
    const { stage } = toOutcome(aRow());

    expect(stage.kind).toBe('closed');
    expect(stage.kind === 'closed' && stage.at).toEqual(LATER);
    expect(
      stage.kind === 'closed' && stage.measures.map((each) => each.measure),
    ).toEqual(CHANGE_MEASURES);
  });

  it.each(['closed', 'superseded'] as const)(
    'rejects a %s outcome that is measured again',
    (closedAs) => {
      expect(() => toOutcome(aRow({ closedAs, remeasureAt: LATER }))).toThrow(
        new InconsistentStateError(
          'config change outcome',
          'is measured again only while it collects',
        ),
      );
    },
  );
});
