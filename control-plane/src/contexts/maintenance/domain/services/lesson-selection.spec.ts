import {
  aLesson,
  changeOf,
  evidenceOf,
  LEARNED_AT,
  PLACE,
} from '@maintenance/domain/aggregates/lesson.fake-spec';
import {
  type LessonFocus,
  lessonsForBrief,
  supersededOf,
} from '@maintenance/domain/services/lesson-selection';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { itemAt } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const FOCUS: LessonFocus = {
  teamId: PLACE.teamId,
  lineId: PLACE.lineId,
  stationId: PLACE.stationId,
  failureModes: ['failing-tool-call'],
  components: [],
};

const NOW = new Date(LEARNED_AT.getTime() + DAY_MS);

const idsOf = (focus: LessonFocus, ...lessons: ReturnType<typeof aLesson>[]) =>
  lessonsForBrief(lessons, focus, NOW).map((each) => each.id.value);

describe('the lessons a brief reads', () => {
  it('reads up to five of the station’s lessons, its failure mode first, then the most confident', () => {
    const others = Array.from({ length: 5 }, (_, at) =>
      aLesson({
        id: `other_${at}`,
        place: { failureMode: 'retry-loop', cue: `When runs show: loop ${at}` },
      }),
    );
    const canary = aLesson({
      id: 'canary',
      evidence: [
        evidenceOf({ source: 'canary', ref: 'canary_1', finding: 'helped' }),
      ],
      place: { failureMode: 'retry-loop', cue: 'When runs show: canaried' },
    });
    const mode = aLesson({ id: 'mode' });

    expect(idsOf(FOCUS, ...others, canary, mode)).toEqual([
      'mode',
      'canary',
      'other_0',
      'other_1',
      'other_2',
    ]);
  });

  it('reads a lesson about the part the brief asks about before one that is only newer', () => {
    const asked = aLesson({ id: 'asked', component: 'skill' });
    const newer = aLesson({
      id: 'newer',
      place: { cue: 'When runs show: npm test fails twice' },
      evidence: [evidenceOf({ at: new Date(LEARNED_AT.getTime() + 60_000) })],
    });

    expect(idsOf(FOCUS, asked, newer)).toEqual(['newer', 'asked']);
    expect(idsOf({ ...FOCUS, components: ['skill'] }, newer, asked)).toEqual([
      'asked',
      'newer',
    ]);
  });

  it('leaves out lessons of other stations, ones only the gate speaks for, and ones with no new evidence for 90 days', () => {
    expect(
      idsOf(
        FOCUS,
        aLesson({
          id: 'elsewhere',
          place: { stationId: StationId.of('station_review') },
        }),
        aLesson({
          id: 'gate',
          evidence: [evidenceOf({ source: 'gate', proposerVisible: false })],
        }),
        aLesson({
          id: 'stale',
          place: { cue: 'When runs show: stale' },
          evidence: [evidenceOf({ at: new Date(NOW.getTime() - 91 * DAY_MS) })],
        }),
      ),
    ).toEqual([]);
    expect(
      idsOf(
        { ...FOCUS, stationId: null },
        aLesson({
          id: 'line',
          place: { stationId: StationId.of('station_review') },
        }),
        aLesson({ id: 'other line', place: { lineId: LineId.of('line_2') } }),
      ),
    ).toEqual(['line']);
  });

  it('reads lessons with the same key as one, the strongest on what proposers may see, so a gate result never chooses', () => {
    const screened = aLesson({ id: 'screened' });
    const picked = aLesson({
      id: 'picked',
      change: changeOf('cand_2'),
      evidence: [
        evidenceOf({
          source: 'pick',
          proposerVisible: false,
          finding: 'helped',
        }),
        evidenceOf({
          source: 'pull-request',
          ref: 'pr',
          finding: null,
          note: 'Declined: too broad.',
          at: new Date(LEARNED_AT.getTime() - 1),
        }),
      ],
    });

    expect(idsOf(FOCUS, picked, screened)).toEqual(['screened']);
  });
});

describe('the lessons a brief reads across lines (DOP-45)', () => {
  const confident = [
    evidenceOf({ source: 'before-after', ref: 'pr', finding: 'helped' }),
  ];

  it('reads a team lesson learned on another line, and a narrower one it echoes through it', () => {
    const team = aLesson({
      id: 'team',
      place: {
        scope: 'team',
        lineId: LineId.of('line_2'),
        stationId: StationId.of('station_ship'),
      },
      evidence: confident,
    });
    const echoed = aLesson({
      id: 'echoed',
      place: { scope: 'line', cue: `${PLACE.cue} out of the shell` },
      evidence: confident,
    });

    expect(idsOf(FOCUS, team)).toEqual(['team']);
    expect(idsOf(FOCUS, team, echoed)).toEqual(['team']);
    expect(
      idsOf(FOCUS, team, aLesson({ id: 'other', place: { scope: 'line' } })),
    ).toEqual(['other', 'team']);

    // Two lines that widened at once read as one, the stronger.
    const canaried = aLesson({
      id: 'canaried',
      place: { scope: 'team', cue: `${PLACE.cue} again` },
      evidence: [
        evidenceOf({ source: 'canary', ref: 'canary_1', finding: 'helped' }),
      ],
    });

    expect(idsOf(FOCUS, team, canaried)).toEqual(['canaried']);
  });
});

describe('superseding lessons of one key', () => {
  it('points a lesson only the gate speaks for at one proposers may see, in any order, and at none when the gate is all there is', () => {
    const gated = (id: string) =>
      aLesson({
        id,
        evidence: [evidenceOf({ source: 'gate', proposerVisible: false })],
      });
    const seen = aLesson({ id: 'seen' });
    const pointers = (...lessons: ReturnType<typeof aLesson>[]) =>
      supersededOf(lessons).map((each) => each.supersededBy?.value ?? null);

    expect(pointers(gated('gated'), seen)).toEqual(['seen', null]);
    expect(pointers(seen, gated('gated'))).toEqual([null, 'seen']);
    expect(pointers(gated('one'), gated('other'))).toEqual([null, null]);
  });

  it('points every lesson at the strongest on what proposers may see, and the strongest at none, so a gate result never chooses', () => {
    const screened = aLesson({ id: 'screened' });
    const picked = aLesson({
      id: 'picked',
      change: changeOf('cand_2'),
      evidence: [
        evidenceOf({
          source: 'pick',
          proposerVisible: false,
          finding: 'helped',
        }),
      ],
    });
    const canary = aLesson({
      id: 'canary',
      change: changeOf('cand_3'),
      evidence: [
        evidenceOf({ source: 'canary', ref: 'canary_1', finding: 'helped' }),
      ],
    });
    const pointed = supersededOf([screened, picked]);

    expect(itemAt(pointed, 0)).toBe(screened);
    expect(itemAt(pointed, 1)?.supersededBy?.value).toBe('screened');
    expect(
      supersededOf([screened, canary]).map(
        (each) => each.supersededBy?.value ?? null,
      ),
    ).toEqual(['canary', null]);
    expect(itemAt(supersededOf([picked]), 0)?.supersededBy).toBeNull();
  });
});
