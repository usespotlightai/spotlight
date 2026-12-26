import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { filingBlockOf } from '@maintenance/domain/services/filing-block';
import { waitingReasonOf } from '@maintenance/domain/services/pattern-waiting-reason';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-12T02:00:00.000Z');

const ROUTES_ALL = { files: true, searches: true, takesTasks: true };

const codebase = aToolCallPattern({
  id: 'pattern_git_status',
  detector: 'failing-tool-call',
  command: 'git status',
  error: 'fatal: not a git repository',
  tasks: ['task_a', 'task_b', 'task_c'],
  at: NOW,
});

const station = aToolCallPattern({
  id: 'pattern_gh',
  detector: 'failing-tool-call',
  command: 'gh pr create',
  error: 'To get started with GitHub CLI, please run: gh auth login',
  tasks: ['task_a', 'task_b', 'task_c'],
  at: NOW,
});

describe('why a surfaced pattern waits for the team (R11-P3-22)', () => {
  it('says nothing while Spotlight files or searches it by itself', () => {
    expect(waitingReasonOf(codebase, 'task', ROUTES_ALL, NOW)).toBeNull();
    expect(waitingReasonOf(station, 'search', ROUTES_ALL, NOW)).toBeNull();
  });

  it('says why in one sentence when the line routes nothing of its kind', () => {
    expect(
      waitingReasonOf(
        codebase,
        'task',
        { ...ROUTES_ALL, takesTasks: false },
        NOW,
      ),
    ).toBe(
      'The line has no maintenance station that takes tasks, so it waits for one.',
    );
    expect(
      waitingReasonOf(codebase, 'task', { ...ROUTES_ALL, files: false }, NOW),
    ).toBe(
      'The line does not file tasks by itself, so it waits for you to file one.',
    );
    expect(
      waitingReasonOf(
        station,
        'search',
        { ...ROUTES_ALL, searches: false },
        NOW,
      ),
    ).toBe(
      'The line does not search its stations by itself, so it waits for you to start one.',
    );
  });

  it('leaves a filed pattern, and one linked under another, to their route', () => {
    const none = { files: false, searches: false, takesTasks: false };

    expect(
      waitingReasonOf(aFiledPattern('filed', NOW), 'task', none, NOW),
    ).toBeNull();
    expect(
      waitingReasonOf(
        codebase.linkedTo(station, 'Same fault', NOW),
        'search',
        none,
        NOW,
      ),
    ).toBeNull();
  });

  it('gives every surfaced, unrouted pattern on a line that routes nothing a reason or a team step', () => {
    const none = { files: false, searches: false, takesTasks: false };

    for (const filesTo of [
      'task',
      'search',
      'memory',
      'memory-change',
    ] as const) {
      expect(waitingReasonOf(codebase, filesTo, none, NOW)).not.toBeNull();
    }
  });

  it('says nothing while a station search is already asked for, by hand or by Spotlight', () => {
    const asked = station.claimedForSearch(NOW);

    expect(
      waitingReasonOf(asked, 'search', { ...ROUTES_ALL, searches: false }, NOW),
    ).toBeNull();
  });

  it('says why the station refused the search Spotlight asked for, and a person cannot ask one it would refuse (R11-P3-24)', () => {
    const refusal =
      'Search is off for the station in the Terraform of the line.';
    const refused = station
      .claimedForSearch(NOW)
      .searchRefused(
        NOW,
        { reason: refusal, retryAt: new Date(NOW.getTime() + 60 * 60_000) },
        NOW,
        null,
      );

    expect(
      filingBlockOf(refused, { hasStation: true, maxOpen: 1 }, [], NOW, true),
    ).toBe('search-refused');
    expect(waitingReasonOf(refused, 'search', ROUTES_ALL, NOW)).toBe(refusal);
    expect(() => refused.claimedForSearch(NOW, true)).toThrow(
      'searched again by Spotlight',
    );
    expect(refused.claimedForSearch(NOW).filingBlock(NOW)).toBe('search-asked');
    expect(
      filingBlockOf(
        refused.searchRefusalLifted(),
        { hasStation: true, maxOpen: 1 },
        [],
        NOW,
        true,
      ),
    ).toBeNull();
  });

  it('offers no person a search through a pattern linked under one whose station refused it (R11-P3-24)', () => {
    const refused = station.claimedForSearch(NOW).searchRefused(
      NOW,
      {
        reason: 'Search is off for the station.',
        retryAt: new Date(NOW.getTime() + 60 * 60_000),
      },
      NOW,
      null,
    );
    const follower = aToolCallPattern({
      id: 'pattern_gh_edit',
      detector: 'failing-tool-call',
      command: 'gh pr edit',
      error: 'To get started with GitHub CLI, please run: gh auth login',
      tasks: ['task_a', 'task_b', 'task_c'],
      at: NOW,
    }).linkedTo(refused, 'Same fault', NOW);

    expect(
      filingBlockOf(
        follower,
        { hasStation: true, maxOpen: 1 },
        [refused, follower],
        NOW,
        true,
      ),
    ).toBe('search-refused');
  });
});
