import {
  ON_STATION_SUCCESS,
  Pattern,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aSearchedPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { searchAgainOf } from '@maintenance/domain/services/search-again';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const ENDED = new Date('2026-12-03T07:27:44.000Z');
const HOUR = 60 * 60 * 1000;
const after = (hours: number): Date => new Date(ENDED.getTime() + hours * HOUR);

const REASON =
  'No candidate did better than the live config on the searched tasks.';

const claimOf = (pattern: Pattern): string =>
  present(searchEvidenceOf(pattern)?.code);

// Its search ended with a verdict on tasks 1 and 2, compared on the pattern's judged claim.
const ended = (comparedOn: string | null = null): Pattern => {
  const searched = aSearchedPattern('pattern_runbook', after(-48));

  return searched.searchEnded(
    REASON,
    ENDED,
    'team',
    comparedOn ?? claimOf(searched),
  );
};

const correctedOn = (pattern: Pattern, tasks: readonly string[]): Pattern =>
  tasks.reduce(
    (built, task, place) =>
      built.joined(memberOf(`new_${place}`, task, after(1 + place)), true),
    pattern,
  );

describe('searching a pattern again after its search ended with a verdict (DOP-33)', () => {
  it('searches again once searches compare on the pattern’s own signal where that search compared on the station’s success, after a day', () => {
    const pattern = ended(ON_STATION_SUCCESS);

    expect(searchAgainOf(pattern, after(23))).toBeNull();
    expect(searchAgainOf(pattern, after(24))).toEqual({
      kind: 'signal',
      from: 'success',
      to: 'judged-claim',
    });
  });

  it('searches again once the pattern showed on at least as many new tasks at the station as that search saw, and on 3 or more', () => {
    const pattern = ended();

    expect(searchAgainOf(pattern, after(48))).toBeNull();
    expect(
      searchAgainOf(correctedOn(pattern, ['task_1', 'task_3']), after(48)),
    ).toBeNull();
    expect(
      searchAgainOf(
        correctedOn(pattern, ['task_3', 'task_4', 'task_4']),
        after(48),
      ),
    ).toBeNull();
    expect(
      searchAgainOf(
        correctedOn(pattern, ['task_3', 'task_4', 'task_5']),
        after(48),
      ),
    ).toEqual({ kind: 'evidence', seen: 2, since: 3 });
  });

  it('counts only the tasks at the station it was searched at', () => {
    const elsewhere = ['task_3', 'task_4', 'task_5'].reduce(
      (built, task, place) =>
        built.joined(
          {
            ...memberOf(`review_${place}`, task, after(1)),
            stationId: StationId.of('station_review'),
          },
          true,
        ),
      ended(),
    );

    expect(searchAgainOf(elsewhere, after(48))).toBeNull();
  });

  it('leaves it to the team when Spotlight does not know what that search compared on, as for a change a person closed', () => {
    const grown = correctedOn(
      aSearchedPattern('pattern_closed', after(-48)).searchEnded(
        'Closed by a person.',
        ENDED,
      ),
      ['task_3', 'task_4', 'task_5'],
    );

    expect(grown.searchEnd?.comparedOn).toBeNull();
    expect(searchAgainOf(grown, after(48))).toBeNull();
  });

  it('asks nothing of a search that stopped without a verdict or waits for a canary: those are asked for anyway', () => {
    const searched = aSearchedPattern('pattern_retry', after(-48));

    expect(
      searchAgainOf(
        searched.searchEnded(REASON, ENDED, 'retry', ON_STATION_SUCCESS),
        after(48),
      ),
    ).toBeNull();
    expect(
      searchAgainOf(
        searched.searchEnded(REASON, ENDED, 'canary', ON_STATION_SUCCESS),
        after(48),
      ),
    ).toBeNull();
  });

  it('waits out the station’s refusal of the last ask', () => {
    const pattern = ended(ON_STATION_SUCCESS);
    const claimed = pattern.claimedForSearch(after(30));
    const refused = claimed.searchRefused(
      after(30),
      {
        reason:
          'A search of the station is running and takes no more candidates.',
        retryAt: after(31),
      },
      after(30),
      null,
    );

    expect(searchAgainOf(refused, after(30.5))).toBeNull();
    expect(searchAgainOf(refused, after(31))).toMatchObject({
      kind: 'signal',
    });
  });

  it('compares a canary’s code, which names only its detector, by that mode (DOP-33)', () => {
    const pattern = ended('{"mode":"judged-claim"}');

    expect(searchAgainOf(pattern, after(48))).toBeNull();
    expect(
      searchAgainOf(ended('{"mode":"unused-skill"}'), after(48)),
    ).toMatchObject({ kind: 'signal', from: 'unused-skill' });
  });

  it('weighs a usage pattern by the tasks it was found on when its search ended', () => {
    const station = StationId.of('station_build');
    const findingOf = (
      tasks: number,
      change: Partial<UsageFindingParts> = {},
    ) =>
      UsageFinding.found({
        detector: 'failing-tool-call',
        stationId: station,
        subject: JSON.stringify(['bash', null, 'No such tool available: bash']),
        summary: `Implementation runs fail bash on ${tasks} tasks in 14 days`,
        proposal: null,
        measure: { value: tasks, threshold: 3, unit: 'tasks', currency: null },
        runs: tasks,
        tasks,
        from: after(-72),
        to: after(-48),
        agentFingerprint: null,
        facts: [],
        examples: [
          {
            runId: RunId.of('run_b'),
            taskId: TaskId.of('task_b'),
            beganAt: after(-72),
            note: 'Failed, then 6 more steps',
            output: null,
            steps: [],
          },
        ],
        namedTasks: [{ taskId: TaskId.of('task_b'), name: 'B' }],
        ...change,
      });
    const found = Pattern.ofFinding({
      id: PatternId.of('pattern_bash'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      finding: findingOf(3),
      now: after(-48),
      surfaces: true,
    });
    const searched = found
      .claimedForSearch(after(-47))
      .filedToSearch(after(-47), after(-47));
    const code = claimOf(searched);
    const done = searched.searchEnded(REASON, ENDED, 'team', code);

    expect(done.searchEnd?.seenTasks).toBe(3);
    expect(
      searchAgainOf(done.measured(findingOf(5), after(40), true), after(48)),
    ).toBeNull();
    expect(
      searchAgainOf(done.measured(findingOf(6), after(40), true), after(48)),
    ).toEqual({ kind: 'evidence', seen: 3, since: 3 });
  });
});
