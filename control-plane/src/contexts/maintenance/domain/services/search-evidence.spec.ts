import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { signalOfCode } from '@maintenance/domain/services/pattern-signal';
import { errorOf } from '@maintenance/domain/services/run-digests';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { LIVE_ONLY_REFUSALS } from '@maintenance/domain/value-objects/failure-mode';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T12:00:00.000Z');

const STATION = StationId.of('station_build');

const ERROR =
  '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.</tool_use_error>';

const PLACE = {
  id: PatternId.of('pattern_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
};

const found = (change: Partial<UsageFindingParts> = {}): Pattern =>
  Pattern.ofFinding({
    ...PLACE,
    finding: UsageFinding.found({
      detector: 'failing-tool-call',
      stationId: STATION,
      subject: JSON.stringify(['bash', null, ERROR]),
      summary: 'Implementation runs fail bash on 3 tasks in 14 days',
      proposal: null,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: NOW,
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples: [
        {
          runId: RunId.of('run_b'),
          taskId: TaskId.of('task_b'),
          beganAt: NOW,
          note: 'Failed, then 6 more steps',
          output: null,
          steps: [],
        },
      ],
      namedTasks: [
        { taskId: TaskId.of('task_a'), name: 'A' },
        { taskId: TaskId.of('task_b'), name: 'B' },
      ],
      ...change,
    }),
    now: NOW,
    surfaces: true,
  });

describe('what a station search compares on for a pattern', () => {
  it('gives a usage pattern its per-run signal and the tasks and runs it was found on', () => {
    const evidence = searchEvidenceOf(found());

    expect(evidence).toMatchObject({
      gate: 'yes',
      countsToolErrors: true,
      tasks: [TaskId.of('task_a'), TaskId.of('task_b')],
      runs: [{ runId: RunId.of('run_b'), taskId: TaskId.of('task_b') }],
    });
    expect(signalOfCode(evidence?.code ?? '')).toEqual({
      mode: 'failing-tool-call',
      failure: JSON.stringify(['bash', null, ERROR]),
    });
  });

  it('tells a search that a cost pattern lowers cost, and no other pattern (R11-P2-75)', () => {
    expect(searchEvidenceOf(found())?.lowersCost).toBe(false);
    expect(
      searchEvidenceOf(
        found({
          detector: 'cost-outlier',
          subject: null,
          measure: { value: 6, threshold: 3, unit: 'USD', currency: 'USD' },
          runs: 6,
        }),
      )?.lowersCost,
    ).toBe(true);
  });

  it('proposes a pattern of a mode no replay shows for a canary, with its tasks to leave out of the control tasks', () => {
    expect(
      searchEvidenceOf(
        found({
          detector: 'unused-skill',
          subject: 'release-notes',
          summary: 'Implementation never loads the skill release-notes',
          examples: [],
          runs: 30,
          tasks: 2,
        }),
      ),
    ).toEqual({
      code: JSON.stringify({ mode: 'unused-skill' }),
      shows: 'Implementation never loads the skill release-notes',
      gate: 'no',
      proof: 'canary',
      unused: [{ kind: 'skill', name: 'release-notes' }],
      tasks: [TaskId.of('task_a'), TaskId.of('task_b')],
      runs: [],
      recent: null,
      countsToolErrors: false,
      lowersCost: false,
      claim: null,
    });
  });

  it('names a tool no run used as unused, as it does a skill (R11-P3-25)', () => {
    expect(
      searchEvidenceOf(
        found({
          detector: 'unused-skill',
          subject: 'tool:checks',
          summary: 'Implementation never calls the tool checks',
          examples: [],
          runs: 37,
          tasks: 2,
        }),
      )?.unused,
    ).toEqual([{ kind: 'tool', name: 'checks' }]);
  });

  it('says how often the pattern came, over the days since it was first seen, when asked as of a time', () => {
    const pattern = found();
    const { evidence } = pattern;
    const from =
      evidence.source === 'usage' ? evidence.finding.from : new Date(0);
    const now = new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);

    expect(searchEvidenceOf(pattern, now)?.recent).toEqual({
      tasks: evidence.source === 'usage' ? evidence.finding.tasks : 0,
      days: 14,
    });
    expect(searchEvidenceOf(pattern)?.recent).toBeNull();
  });

  it('proposes a pattern for a canary once a search found that it hits runs at random, and by replay before', () => {
    const asked = found().claimedForSearch(NOW);
    const ended = asked
      .filedToSearch(NOW, NOW)
      .searchEnded(
        'A replay cannot prove a fix for this pattern.',
        NOW,
        'canary',
      );

    expect(searchEvidenceOf(found())?.proof).toBe('replay');
    expect(searchEvidenceOf(ended)).toMatchObject({
      gate: 'yes',
      proof: 'canary',
    });
    expect(ended.searchesAutomatically(NOW)).toBe(true);
    expect(
      found()
        .claimedForSearch(NOW)
        .filedToSearch(NOW, NOW)
        .searchEnded('No candidate did better.', NOW)
        .searchesAutomatically(NOW),
    ).toBe(false);
  });

  it('proposes a failing call only a live run refuses for a canary from the start, since no replay can make it fail', () => {
    const refused = found({
      subject: JSON.stringify([
        'Bash',
        'spotlight handover',
        'a person already answered this ask: act on their answer, and hand over to review again only with a new question.',
      ]),
    });

    expect(searchEvidenceOf(refused)).toMatchObject({
      gate: 'yes',
      proof: 'canary',
      countsToolErrors: true,
    });
    expect(searchEvidenceOf(found())?.proof).toBe('replay');
  });

  it('proves a handover refused for the missing pull request with replays, which owe it as their originals did (R11-P1-90)', () => {
    const refused = found({
      subject: JSON.stringify([
        'Bash',
        'spotlight handover',
        'the task has no pull request, and this station opens it. Open it with `spotlight tools call pull-request --title "…" --body "…"`, then hand over as done again.',
      ]),
    });

    expect(searchEvidenceOf(refused)?.proof).toBe('replay');
  });

  it('knows the runner’s live-only refusals word for word', () => {
    const runner = readFileSync(
      join(
        __dirname,
        '../../../../../../data-plane/runner/internal/agentapi/agentapi.go',
      ),
      'utf8',
    ).replace(/"\s*\+\s*"/g, '');

    for (const refusal of LIVE_ONLY_REFUSALS) {
      expect(runner).toContain(refusal);
    }
  });

  it('keeps each live-only refusal in the error kind a failing handover is digested to', () => {
    const refusals = [
      'the task has no pull request, and this station opens it: open it with `spotlight tools call pull-request --title "…" --body "…"`, then hand over as done again',
      'a person already answered this ask: act on their answer, and hand over to review again only with a new question',
    ];

    for (const live of LIVE_ONLY_REFUSALS) {
      const refusal = refusals.find((each) => each.startsWith(live)) ?? '';
      const { kind } = errorOf({
        head: refusal,
        omittedLines: 0,
        tail: '',
        failureLines: [],
      });

      expect(kind).toContain(live);
    }
  });

  it('knows the runner owes a replay the pull request only where it stands in for the tool', () => {
    const session = readFileSync(
      join(
        __dirname,
        '../../../../../../data-plane/runner/internal/session/session.go',
      ),
      'utf8',
    ).replace(/\s+/g, ' ');

    expect(session).toMatch(
      /func owesPullRequest\(run protocol\.Run\) bool \{ if !run\.Spec\.Handover\.OwesPullRequest \|\| searches\(run\) \|\| assists\(run\) \{ return false \} if replays\(run\) \{ return slices\.Contains\(stoodInTools\(run\), protocol\.PullRequestTool\) \}/,
    );
    expect(session).toMatch(
      /if owesPullRequest\(run\) \{ channel\.OwePullRequest\(\) \}/,
    );
  });

  it('gives none for a pattern found on no named task', () => {
    expect(
      searchEvidenceOf(found({ examples: [], namedTasks: [] })),
    ).toBeNull();
  });

  it('compares a pattern of corrections on a claim the judge marks, over the searched station’s corrected tasks, weighed against the other tasks as a noisy signal', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const member = (
      id: string,
      task: string,
      daysAgo: number,
      at = STATION,
    ) => ({
      correctionId: CorrectionId.of(id),
      taskId: TaskId.of(task),
      stationId: at,
      at: new Date(NOW.getTime() - daysAgo * DAY),
      by: 'person' as const,
      revert: false,
    });
    const corrected = Pattern.ofCorrection({
      ...PLACE,
      key: 'k',
      summary: 'The agent leaves the RUNBOOK describing the old behavior',
      type: 'station',
      member: member('c1', 'task_a', 4),
      surfaces: true,
    })
      .joined(member('c2', 'task_a', 3), true)
      .joined(member('c3', 'task_b', 2), true)
      .joined(member('c4', 'task_c', 1, StationId.of('station_review')), true)
      .joined(member('c5', 'task_old', 40), true);
    const runs = [
      { runId: RunId.of('run_a'), taskId: TaskId.of('task_a') },
      { runId: RunId.of('run_c'), taskId: TaskId.of('task_c') },
    ];

    const evidence = searchEvidenceOf(corrected, NOW, runs);

    expect(evidence).toMatchObject({
      gate: 'conditional',
      proof: 'replay',
      countsToolErrors: false,
      lowersCost: false,
      tasks: [TaskId.of('task_a'), TaskId.of('task_b'), TaskId.of('task_old')],
      runs: [runs[0]],
      recent: { tasks: 2, days: 4 },
      claim:
        "The run does the work its task asks for, without this mistake people kept correcting in this station's work: The agent leaves the RUNBOOK describing the old behavior",
    });
    expect(evidence?.shows).toContain('or skips the work');
    expect(signalOfCode(evidence?.code ?? '')).toEqual({
      mode: 'judged-claim',
      claim: evidence?.claim,
      pattern: 'pattern_1',
    });

    const ended = corrected
      .claimedForSearch(NOW)
      .filedToSearch(NOW, NOW)
      .searchEnded(
        'A replay cannot prove a fix for this pattern.',
        NOW,
        'canary',
      );

    expect(searchEvidenceOf(ended, NOW)?.proof).toBe('canary');
  });
});
