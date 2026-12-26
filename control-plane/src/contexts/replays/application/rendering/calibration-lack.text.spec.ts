import { calibrationLackText } from '@replays/application/rendering/calibration-lack.text';
import { describe, expect, it } from 'vitest';

describe('calibrationLackText', () => {
  it('says one task or run as one', () => {
    expect(
      calibrationLackText({
        kind: 'paired',
        read: 1,
        needed: 10,
        set: { lack: 'tasks', more: 1 },
      }),
    ).toBe(
      'Calibration replayed 1 task twice, 10 needed. Accept 1 more task at the station.',
    );
    expect(
      calibrationLackText({
        kind: 'sent-back',
        read: 1,
        needed: 5,
        set: { lack: 'sent-back', more: 1 },
      }),
    ).toBe(
      'Calibration read 1 sent-back task, 5 needed. Send back 1 more first run the station gets wrong.',
    );
  });

  it('says a bar as it is set beside the counts read against it', () => {
    expect(
      calibrationLackText({
        kind: 'off-live',
        misses: [{ figure: 'discordance', count: 5, of: 39, bar: 0.125 }],
      }),
    ).toMatch(
      /^Two replays disagreed on 5 of 39 tasks, at most 12\.5% allowed\./,
    );
  });

  it('says several as several', () => {
    expect(
      calibrationLackText({
        kind: 'sent-back',
        read: 3,
        needed: 5,
        set: { lack: 'sent-back', more: 2 },
      }),
    ).toBe(
      'Calibration read 3 sent-back tasks, 5 needed. Send back 2 more first runs the station gets wrong.',
    );
  });
});
