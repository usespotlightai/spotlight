import { describe, expect, it } from 'vitest';

import {
  type CandidatesStation,
  changeLinkOf,
  costBasisNote,
  formatSource,
  gainExtentOf,
  MIN_GAIN_EXTENT,
  replayedFrontiersOf,
  replayedPoints,
  type SetCandidate,
  stationReplayedPoints,
} from '@/lib/insights-candidates';
import { CANDIDATES } from '@/test/fixtures/insights-candidates';
import { partial } from '@/test/partial';

const implementation = CANDIDATES.stations[0]?.sets[0];
const review = CANDIDATES.stations[1]?.sets[0];
const [picked, terse] = implementation.candidates as readonly SetCandidate[];

describe('formatSource', () => {
  it('names each kind of replayed point', () => {
    expect(formatSource('searched')).toBe('Search');
    expect(formatSource('baseline')).toBe('Live');
  });
});

describe('replayedPoints', () => {
  it('charts the live config on each search’s own tasks and the points the server prices', () => {
    expect(
      replayedPoints(implementation).map((each) => [each.label, each.mark]),
    ).toEqual([
      ['Live config, replayed (the search’s tasks)', 'baseline'],
      ['opus-with-migrations-skill', 'searched'],
      ['sonnet-terse-prompt', 'searched'],
    ]);
  });

  it('leaves off every point the server does not price', () => {
    const labels = replayedPoints(implementation).map((each) => each.label);

    expect(labels).not.toContain('cursor-careful-profile');
    expect(labels).not.toContain('sonnet-plan-first');
  });

  it('charts no live replay for a set that no search started from', () => {
    expect(
      replayedPoints(review).map((each) => [each.label, each.value]),
    ).toEqual([
      ['one-comment-per-problem', 0.75],
      ['review-against-spec', 0.67],
    ]);
  });

  it('names each search’s live replay by its day where a set was searched more than once', () => {
    const [first, second] = implementation.candidates;
    const points = replayedPoints({
      ...implementation,
      candidates: [
        first,
        {
          ...second,
          search: {
            searchId: 'search_2',
            state: 'finished',
            objective: 'success',
            startedAt: '2026-09-28T10:00:00.000Z',
            stopReason: 'iterations-spent',
            verdict: null,
            proof: null,
            seed: {
              successRate: 0.5,
              interval: null,
              costPerRun: 0.5,
              scored: 10,
              chartStatus: 'priced',
            },
          },
        },
      ],
    });

    expect(points.filter((each) => each.mark === 'baseline')).toHaveLength(2);
    expect(points[1]?.label).toMatch(
      /^Live config, replayed \(tasks of the search on .*28/,
    );
  });

  it('keeps the held-out score off the chart’s height', () => {
    const point = replayedPoints(implementation).find(
      (each) => each.label === 'opus-with-migrations-skill',
    );

    expect(point?.value).toBe(0.72);
    expect(point?.heldOut).toBe('67% of 7 held-out runs');
  });

  it('carries a held-out score only, never a reason there is none', () => {
    const terse = replayedPoints(implementation).find(
      (each) => each.label === 'sonnet-terse-prompt',
    );

    expect(terse?.heldOut).toBeNull();
  });
});

describe('replayedFrontiersOf', () => {
  it('joins each search’s frontier from cheapest to dearest', () => {
    const frontiers = replayedFrontiersOf(replayedPoints(implementation));

    expect(frontiers.map((each) => each.map((point) => point.label))).toEqual([
      [
        'sonnet-terse-prompt',
        'Live config, replayed (the search’s tasks)',
        'opus-with-migrations-skill',
      ],
    ]);
  });
});

describe('stationReplayedPoints', () => {
  it('takes only the station’s sets priced in the agent configs’ currency', () => {
    expect(
      stationReplayedPoints(CANDIDATES, 'station_review', 'USD')?.map(
        (each) => each.label,
      ),
    ).toEqual(['one-comment-per-problem', 'review-against-spec']);
    expect(stationReplayedPoints(CANDIDATES, 'station_review', 'EUR')).toEqual(
      [],
    );
    expect(stationReplayedPoints(CANDIDATES, 'station_review', null)).toEqual(
      [],
    );
  });

  it('tells a station with nothing replayed from one with nothing priced', () => {
    expect(stationReplayedPoints(CANDIDATES, 'station_gone', 'USD')).toBeNull();
  });
});

describe('changeLinkOf', () => {
  it('leads to the config pull request', () => {
    expect(changeLinkOf(picked)).toBe(
      'https://github.com/acme/spotlight-config/pull/42',
    );
  });

  it('leads nowhere without a pull request, or before it has an address', () => {
    expect(changeLinkOf(terse)).toBeNull();
    expect(
      changeLinkOf({
        ...picked,
        pullRequest: {
          id: 'pr',
          state: 'opening',
          closedBecause: null,
          closeFailure: null,
          url: null,
          reason: null,
        },
      }),
    ).toBeNull();
  });
});

describe('costBasisNote', () => {
  const candidate = picked;

  it('says nothing when the cost covers the runs the rates do', () => {
    expect(costBasisNote(candidate)).toBeNull();
  });

  it('says the cost covers all scored runs when live is priced in another currency', () => {
    expect(
      costBasisNote({
        ...candidate,
        shown: { ...candidate.shown, basis: 'compared', costBasis: 'overall' },
      }),
    ).toBe(
      'Cost is over all its scored runs. The live config is priced in another currency.',
    );
  });
});

const stationWith = (
  gains: readonly ({ low: number; high: number } | null)[],
): CandidatesStation =>
  partial<CandidatesStation>({
    sets: [
      partial<CandidatesStation['sets'][number]>({
        candidates: gains.map((gain) =>
          partial<SetCandidate>({
            gainOverLive:
              gain &&
              partial<NonNullable<SetCandidate['gainOverLive']>>({
                ...gain,
                gain: (gain.low + gain.high) / 2,
              }),
          }),
        ),
      }),
    ],
  });

describe('gainExtentOf', () => {
  it('reaches the widest likely range on either side, up to the next 10 points', () => {
    expect(
      gainExtentOf([
        stationWith([
          { low: -0.12, high: 0.31 },
          { low: -0.44, high: 0.02 },
        ]),
      ]),
    ).toBeCloseTo(0.5);
  });

  it('keeps a floor where every gain is small or none was compared', () => {
    expect(gainExtentOf([stationWith([{ low: -0.03, high: 0.05 }])])).toBe(
      MIN_GAIN_EXTENT,
    );
    expect(gainExtentOf([stationWith([null])])).toBe(MIN_GAIN_EXTENT);
  });
});
