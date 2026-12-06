import { describe, expect, it } from 'vitest';

import {
  alertOnInsightsPath,
  alertFacts,
  formatFiring,
  formatMeasureValue,
  formatResolved,
  type StationAlertFiring,
  thresholdLine,
} from '@/lib/station-alert';
import { partial } from '@/test/partial';

const alert = (over: Partial<StationAlertFiring>): StationAlertFiring =>
  partial<StationAlertFiring>({
    rule: {
      measure: 'cost_per_run',
      risesBy: null,
      fallsBy: null,
      above: 2,
      below: null,
      over: 1,
    },
    value: 2.5,
    baseline: null,
    change: null,
    currency: 'USD',
    ...over,
  });

describe('formatFiring', () => {
  it('says what the runs it watches came to', () => {
    expect(formatFiring(alert({}))).toBe(
      'The last run cost $2.50, above the $2.00 alert level.',
    );
  });

  it('says how many runs did it, and the rise from the runs before', () => {
    expect(
      formatFiring(
        alert({
          rule: {
            measure: 'failed_rate',
            risesBy: 0.1,
            fallsBy: null,
            above: null,
            below: null,
            over: 5,
          },
          value: 0.4,
          baseline: 0.2,
          change: {
            unit: 'points',
            by: 0.2,
            fromZero: false,
            direction: 'up',
            tone: 'bad',
          },
        }),
      ),
    ).toBe('40% of the last 5 runs failed, up from 20%.');
  });

  it('names timed out as the cause of the failed runs that timed out', () => {
    expect(
      formatFiring(
        alert({
          rule: {
            measure: 'failed_rate',
            risesBy: null,
            fallsBy: null,
            above: 0.3,
            below: null,
            over: 5,
          },
          value: 0.4,
          timedOut: 2,
        }),
      ),
    ).toBe(
      '40% of the last 5 runs failed, above the 30% alert level. 2 of them timed out.',
    );
  });

  it('says the runs stayed level with the ones before when the server reads no move', () => {
    expect(
      formatFiring(
        alert({
          rule: {
            measure: 'cost_per_run',
            risesBy: 0.5,
            fallsBy: null,
            above: null,
            below: null,
            over: 1,
          },
          baseline: 2.5,
          change: {
            unit: 'percent',
            by: 0,
            fromZero: false,
            direction: 'same',
            tone: 'flat',
          },
        }),
      ),
    ).toBe('The last run cost $2.50, the same as $2.50.');
  });
});

describe('formatResolved', () => {
  it('says the runs came back under a level or rise, and back over a floor or fall', () => {
    expect(formatResolved(alert({}), '4 Oct')).toBe(
      'Back under the $2.00 alert level since 4 Oct',
    );
    expect(
      formatResolved(
        alert({
          rule: {
            measure: 'merged_rate',
            risesBy: null,
            fallsBy: null,
            above: null,
            below: 0.4,
            over: 5,
          },
        }),
        '4 Oct',
      ),
    ).toBe('Back over the 40% alert level since 4 Oct');
  });
});

describe('alertFacts', () => {
  const days = { fired: '1 Oct', resolved: null };

  it('lists the state, the value, and the rule of a level alert', () => {
    expect(alertFacts(alert({}), days)).toEqual([
      ['State', 'Firing since 1 Oct'],
      ['Cost per run', '$2.50 for the last run'],
      ['Alert', 'Goes above $2.00 in a single run'],
    ]);
  });

  it('adds the runs before, the timed-out runs, and the day it resolved', () => {
    expect(
      alertFacts(
        alert({
          rule: {
            measure: 'failed_rate',
            risesBy: 0.15,
            fallsBy: null,
            above: null,
            below: null,
            over: 5,
          },
          value: 0.4,
          baseline: 0.2,
          timedOut: 2,
        }),
        { fired: '1 Oct', resolved: '4 Oct' },
      ),
    ).toEqual([
      ['State', 'Back under the alert since 4 Oct'],
      ['Failed rate', '40% of the last 5 runs'],
      ['Timed out', '2 runs'],
      ['Before', '20% over the 5 runs before'],
      ['Alert', expect.stringMatching(/^Rises .* over 5 runs$/)],
    ]);
  });
});

describe('formatMeasureValue', () => {
  it('shows a rate as a share and a cost in its currency', () => {
    expect(formatMeasureValue('merged_rate', 0.25, null)).toBe('25%');
    expect(formatMeasureValue('cost_per_run', 3, 'EUR')).toBe('3.00 EUR');
    expect(formatMeasureValue('merged_rate', null, null)).toBe('–');
  });

  it('shows a cost as a bare amount where its currency is not known', () => {
    expect(formatMeasureValue('cost_per_run', 3, null)).toBe('3.00');
  });
});

describe('thresholdLine', () => {
  it('draws a level, and no line for a rise or fall', () => {
    expect(thresholdLine(alert({}))).toBe(2);
    expect(
      thresholdLine(
        alert({
          rule: {
            measure: 'failed_rate',
            risesBy: 0.1,
            fallsBy: null,
            above: null,
            below: null,
            over: 5,
          },
        }),
      ),
    ).toBeNull();
  });
});

describe('alertOnInsightsPath', () => {
  it('opens the station on the Stations tab, over the period the server says contains the alert', () => {
    expect(
      alertOnInsightsPath(
        'acme',
        'team_1',
        alert({ stationId: 'station_1', insightsPeriod: '7d' }),
      ),
    ).toBe(
      '/w/acme/team/team_1/insights?tab=stations&period=7d#station-station_1',
    );
    expect(
      alertOnInsightsPath(
        'acme',
        'team_1',
        alert({ stationId: 'station_1', insightsPeriod: '30d' }),
      ),
    ).toBe('/w/acme/team/team_1/insights?tab=stations#station-station_1');
  });
});
