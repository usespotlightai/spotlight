import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  aged,
  asRunFilter,
  byAge,
  formatImage,
  inRunFilter,
  type Run,
  runStatus,
  stoppable,
  shownProgress,
  underway,
  waitReason,
  waitWordsOf,
  waitsOnPerson,
} from '@/lib/run';
import { partial } from '@/test/partial';

const NOW = new Date(2026, 7, 30, 12, 0, 0);

const on = (days: number, hour = 12) =>
  new Date(2026, 7, 30 - days, hour, 0, 0).toISOString();

describe('aged', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => vi.useRealTimers());

  it('reads as today within the calendar day', () => {
    expect(aged(on(0))).toBe('Today');
  });

  it('reads the small hours of this morning as today', () => {
    expect(aged(on(0, 0))).toBe('Today');
  });

  it('reads as yesterday the calendar day before', () => {
    expect(aged(on(1))).toBe('Yesterday');
  });

  it('reads last night as yesterday', () => {
    expect(aged(on(1, 23))).toBe('Yesterday');
  });

  it('reads early yesterday as yesterday', () => {
    expect(aged(on(1, 1))).toBe('Yesterday');
  });

  it('counts days up to a fortnight', () => {
    expect(aged(on(8))).toBe('8 days ago');
  });

  it('counts weeks beyond that', () => {
    expect(aged(on(21))).toBe('3 weeks ago');
  });

  it('counts months beyond two', () => {
    expect(aged(on(90))).toBe('3 months ago');
  });
});

describe('byAge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => vi.useRealTimers());

  it('gathers neighbours sharing an age, newest first', () => {
    const grouped = byAge([
      { startedAt: on(0, 11) },
      { startedAt: on(0, 9) },
      { startedAt: on(8) },
    ]);

    expect(grouped.map(([age, ofAge]) => [age, ofAge.length])).toEqual([
      ['Today', 2],
      ['8 days ago', 1],
    ]);
  });

  it('keeps the order it was given', () => {
    const grouped = byAge([
      { startedAt: on(0, 11) },
      { startedAt: on(8) },
      { startedAt: on(0, 9) },
    ]);

    expect(grouped.map(([age]) => age)).toEqual([
      'Today',
      '8 days ago',
      'Today',
    ]);
  });

  it('finds nothing in nothing', () => {
    expect(byAge([])).toEqual([]);
  });
});

describe('underway', () => {
  const run = (progress: Run['progress']) => partial<Run>({ progress });

  it('is under way while the server reports progress', () => {
    expect(underway(run('queued'))).toBe(true);
    expect(underway(run('in-progress'))).toBe(true);
    expect(underway(run('stopping'))).toBe(true);
  });

  it('is not under way while it waits on a person, or once it is over', () => {
    expect(underway(run(null))).toBe(false);
  });
});

describe('stoppable', () => {
  const run = (progress: Run['progress'], stoppableByYou = true) =>
    partial<Run>({ progress, stoppableByYou });

  it('is true while the run is in progress and the server lets you stop it', () => {
    expect(stoppable(run('in-progress'))).toBe(true);
  });

  it('is false while it waits for a runner, is stopping, or does nothing', () => {
    expect(stoppable(run('queued'))).toBe(false);
    expect(stoppable(run('stopping'))).toBe(false);
    expect(stoppable(run(null))).toBe(false);
  });

  it('is false where the server does not let you stop it', () => {
    expect(stoppable(run('in-progress', false))).toBe(false);
  });
});

describe('waitsOnPerson', () => {
  const run = (state: Run['state'], progress: Run['progress'] = null) =>
    partial<Run>({ state, progress });

  it('is true while the run is suspended for an answer', () => {
    expect(waitsOnPerson(run('suspended'))).toBe(true);
  });

  it('is false once the person answered', () => {
    expect(waitsOnPerson(run('suspended', 'queued'))).toBe(false);
  });

  it('does not for a run at work, waiting for a runner, or over', () => {
    expect(waitsOnPerson(run('claimed'))).toBe(false);
    expect(waitsOnPerson(run('queued'))).toBe(false);
    expect(waitsOnPerson(run('completed'))).toBe(false);
    expect(waitsOnPerson(run('failed'))).toBe(false);
    expect(waitsOnPerson(run('superseded'))).toBe(false);
    expect(waitsOnPerson(run('cancelled'))).toBe(false);
  });
});

describe('runStatus', () => {
  const run = (
    state: Run['state'],
    exitCode: number | null = null,
    waitingForYou = false,
  ) => partial<Run>({ state, exitCode, progress: null, waitingForYou });

  it('says nothing of a claimed run', () => {
    expect(runStatus(run('claimed'))).toBeNull();
  });

  it('leaves a queued run to the pill that every page shows', () => {
    expect(runStatus(run('queued'))).toBeNull();
  });

  it('reads a run that waits for your answer as waiting for you', () => {
    expect(runStatus(run('suspended', null, true))).toBe('Waiting for you');
  });

  it('says nothing of a run that waits for someone else’s answer', () => {
    expect(runStatus(run('suspended'))).toBeNull();
  });

  it('reads a superseded run as superseded', () => {
    expect(runStatus(run('superseded'))).toBe('Superseded');
  });

  it('reads a cancelled run as cancelled', () => {
    expect(runStatus(run('cancelled'))).toBe('Cancelled');
  });

  it('says nothing of a run that has ended, however it ended', () => {
    expect(runStatus(run('completed', 0))).toBeNull();
    expect(runStatus(run('completed', 1))).toBeNull();
    expect(runStatus(run('failed', -1))).toBeNull();
  });
});

describe('run filters', () => {
  const yours = { waitingForYou: true };
  const theirs = { waitingForYou: false };

  it('lets every run through All', () => {
    expect(inRunFilter('all', yours)).toBe(true);
    expect(inRunFilter('all', theirs)).toBe(true);
  });

  it('lets only the runs the server says wait for you through Waiting for you', () => {
    expect(inRunFilter('waiting-for-you', yours)).toBe(true);
    expect(inRunFilter('waiting-for-you', theirs)).toBe(false);
  });

  it('reads a stored filter it knows', () => {
    expect(asRunFilter('waiting-for-you')).toBe('waiting-for-you');
  });

  it('falls back to All for a filter it does not know', () => {
    expect(asRunFilter('archived')).toBe('all');
  });
});

describe('formatImage', () => {
  it('shortens a digest to what a person compares', () => {
    expect(
      formatImage(
        'ghcr.io/acme/api-runner@sha256:9b2f5c1e0d7a4b3c8e6f1a2d5c7b9e0f3a4d6c8b1e2f5a7c9d0b3e6f8a1c4d7e',
      ),
    ).toBe('ghcr.io/acme/api-runner@sha256:9b2f5c1e0d7a');
  });

  it('leaves a reference with no digest alone', () => {
    expect(formatImage('ghcr.io/acme/api-runner:main')).toBe(
      'ghcr.io/acme/api-runner:main',
    );
  });
});

describe('shownProgress', () => {
  const journal = (runId: string, agentStoppedAt: string | null) => ({
    runId,
    marks: { agentStoppedAt },
  });

  it('shows the progress the server sends', () => {
    expect(shownProgress('in-progress', 'run_1', [])).toBe('in-progress');
    expect(shownProgress(null, 'run_1', [])).toBeNull();
  });

  it('stays stopping until the agent has stopped', () => {
    expect(shownProgress('stopping', 'run_1', [journal('run_1', null)])).toBe(
      'stopping',
    );
  });

  it('is finishing once a journal of the run marks the agent as stopped', () => {
    expect(
      shownProgress('stopping', 'run_1', [
        journal('run_1', null),
        journal('run_1', '2026-08-30T12:00:00.000Z'),
      ]),
    ).toBe('finishing');
  });

  it('leaves out the marks of other runs', () => {
    expect(
      shownProgress('stopping', 'run_2', [
        journal('run_1', '2026-08-30T12:00:00.000Z'),
      ]),
    ).toBe('stopping');
  });
});

describe('waitReason', () => {
  const waiting = {
    reason: 'no-pool-has-room',
    since: '2026-08-30T12:00:00.000Z',
    quiet: null,
    image: null,
    until: null,
    harness: null,
  } as const;

  it('says why a queued run waits', () => {
    expect(waitReason({ state: 'queued', waiting })).toBe(
      'The pools that can take this run are full or not ready for its image. It starts when one of them can take it.',
    );
  });

  it('says that the operator keeps the run off the platform pool', () => {
    expect(
      waitReason({
        state: 'queued',
        waiting: { ...waiting, reason: 'platform-pool-not-allowed' },
      }),
    ).toBe(
      'Only the platform pool can take this run, and the operator of this deployment does not let it take runs that use secrets. Add a runner pool or a host, or ask the operator to allow it.',
    );
  });

  it('says that the only pool that can take the work is off, and whom to ask, for each kind of work', () => {
    const off = { ...waiting, reason: 'platform-pool-disabled' } as const;

    expect(waitReason({ state: 'queued', waiting: off })).toBe(
      'Only the platform pool can take this run, and it is off for this workspace. Ask the operator of this deployment to turn it on, or add a runner pool or a host. If the run uses secrets, ask the operator to allow those too.',
    );

    for (const what of ['chat', 'judging run', 'replay run'] as const) {
      expect(waitWordsOf(off, what)).toBe(
        `Only the platform pool can take this ${what}, and it is off for this workspace. Ask the operator of this deployment to turn it on, or add a runner pool or a host. If the ${what} uses secrets, ask the operator to allow those too.`,
      );
    }
  });

  it('says a run waits for a pool or trust that keeps its working copies', () => {
    expect(
      waitReason({
        state: 'queued',
        waiting: { ...waiting, reason: 'no-pool-keeps-its-working-copies' },
      }),
    ).toMatch(/store that the run’s working copy is in/);
  });

  it('names an egress among what a pool can lack when no pool can take the run', () => {
    expect(
      waitReason({
        state: 'queued',
        waiting: { ...waiting, reason: 'no-pool-matches' },
      }),
    ).toBe(
      'No pool can take this run. Add a pool that has the labels and the image that the run needs, and an egress if the run uses secrets.',
    );
  });

  it('names the image that no online host can start (R11-P2-54)', () => {
    expect(
      waitReason({
        state: 'queued',
        waiting: {
          ...waiting,
          reason: 'image-unavailable',
          image: 'spotlight-runner:local',
        },
      }),
    ).toBe(
      "No online host can start this run's image spotlight-runner:local. Runners shows why.",
    );
    expect(
      waitReason({
        state: 'queued',
        waiting: { ...waiting, reason: 'image-unavailable' },
      }),
    ).toBe(
      'The hosts of a pull pool or a trust can take this run. It starts when one of them does.',
    );
  });

  it('says that no online host has a default image ready, and what to do if it stays so', () => {
    expect(
      waitReason({
        state: 'queued',
        waiting: { ...waiting, reason: 'no-default-image' },
      }),
    ).toBe(
      'This run uses the default image of a host, and no online host has one ready. It starts when one does. If this takes more than a few minutes, restart the host.',
    );
  });

  it('names the agent that no online host has in the image, and what to do', () => {
    const lacking = {
      state: 'queued',
      waiting: { ...waiting, reason: 'harness-unavailable', harness: 'codex' },
    } as const;

    expect(waitReason(lacking, [{ id: 'codex', name: 'Codex' }])).toBe(
      'No online host has Codex in the image that this run uses. Add it to that image, start a host that has it, or change the station’s agent and start the run over.',
    );
    expect(waitReason(lacking)).toBe(
      'No online host has codex in the image that this run uses. Add it to that image, start a host that has it, or change the station’s agent and start the run over.',
    );
  });

  it('leaves the station’s agent out for work that cannot start over', () => {
    const lacking = {
      reason: 'harness-unavailable',
      image: null,
      harness: 'codex',
    } as const;

    expect(waitWordsOf(lacking, 'chat')).toBe(
      'No online host has codex in the image that this chat uses. Add it to that image, or start a host that has it.',
    );
    expect(waitWordsOf(lacking, 'judging run')).toBe(
      'No online host has codex in the image that this judging run uses. Add it to that image, or start a host that has it.',
    );
  });

  it('says nothing for a reason that a newer control plane gives', () => {
    const newer = Object.assign(
      { reason: 'hosts-pull', image: null, harness: null } as const,
      { reason: 'a-newer-reason' },
    );

    expect(waitWordsOf(newer, 'run')).toBeNull();
  });

  it('leaves a run that waits for offline hosts to the line that names them', () => {
    expect(
      waitReason({
        state: 'queued',
        waiting: {
          reason: 'hosts-offline',
          since: waiting.since,
          quiet: { hosts: ['dev-host'], since: waiting.since },
          image: null,
          until: null,
          harness: null,
        },
      }),
    ).toBeNull();
  });

  it('says nothing once the run is no longer queued, or without a reason', () => {
    expect(waitReason({ state: 'claimed', waiting })).toBeNull();
    expect(waitReason({ state: 'queued', waiting: null })).toBeNull();
  });
});
