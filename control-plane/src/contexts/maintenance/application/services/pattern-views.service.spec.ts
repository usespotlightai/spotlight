import type { PatternDto } from '@maintenance/application/dto/maintenance.dto';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedStation,
} from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type {
  StationIcon,
  StationIconsPort,
} from '@maintenance/application/ports/station-icons.port';
import type { UsageMemoriesPort } from '@maintenance/application/ports/usage-memories.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aSurfacedPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  type FindingProse,
  station,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  UsageFinding,
  type UsageExample,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const LINE = LineId.of('line_1');

const REVIEW_ICON: StationIcon = { position: 2, count: 4, color: 'blue' };

const PROSE: FindingProse = {
  headline: 'Review sends work back to Implementation',
  paragraphs: [
    [
      station({ id: StationId.of('station_review'), name: 'Review' }),
      text(' sent work back on '),
      value(3),
      text(' tasks'),
    ],
  ],
  share: null,
  proposal: [
    text('Agree with '),
    station({ id: StationId.of('station_gone'), name: 'Docs' }),
  ],
  examplesLead: 'Sent back',
};

const exampleOf = (task: string): UsageExample => ({
  runId: RunId.of(`run_${task}`),
  taskId: TaskId.of(task),
  beganAt: NOW,
  note: '“The tests do not pass.”',
  output: null,
  steps: [],
});

const usagePattern = (examples: readonly UsageExample[]): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_usage'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LINE,
    finding: UsageFinding.of({
      detector: 'hand-off-bounce',
      stationId: StationId.of('station_build'),
      subject: 'station_review',
      summary: 'Review sent work from Implementation back on 3 tasks',
      proposal: null,
      measure: {
        value: 3,
        threshold: 3,
        unit: 'tasks sent back',
        currency: null,
      },
      runs: 4,
      tasks: 3,
      from: new Date(NOW.getTime() - 60 * 60_000),
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples,
      namedTasks: [],
      prose: PROSE,
    }),
    now: NOW,
    surfaces: true,
  });

const viewsOf = (
  onLine: readonly Pattern[],
  line: Awaited<ReturnType<LinesPort['line']>> = null,
) => {
  const taskNames = vi.fn<WorkPort['taskNames']>(
    async () => new Map([['task_named', 'Fix the login form']]),
  );
  const ofLines = vi.fn<StationIconsPort['ofLines']>(
    async () => new Map([['station_review', REVIEW_ICON]]),
  );
  const views = new PatternViews(
    partial<CorrectionRepository>({ find: async () => [] }),
    partial<CorrectionsWithoutRunPort>({ countOnLine: async () => 0 }),
    partial<PatternRepository>({ ofLine: async () => [...onLine] }),
    partial<LinesPort>({ line: async () => line }),
    partial<RunCountsPort>({ atStation: async () => [0, 0] }),
    partial<WorkPort>({ taskNames, mergedPullRequests: async () => [] }),
    partial<UsageMemoriesPort>({}),
    { ofLines },
    partial<ClockPort>({ now: () => NOW }),
  );

  return { views, taskNames, ofLines };
};

const findingIn = (dto: PatternDto) => {
  if (dto.source !== 'usage') {
    throw new Error('a usage pattern is viewed with its finding');
  }

  return dto.finding;
};

describe('the views of usage patterns', () => {
  it('shows each station in its prose with the icon of that station, and none for a station that is gone', async () => {
    const pattern = usagePattern([exampleOf('task_named')]);
    const { views, ofLines } = viewsOf([pattern]);
    const [summary] = await views.summaries([pattern]);

    expect(findingIn(summary).prose).toEqual({
      headline: 'Review sends work back to Implementation',
      paragraphs: [
        [
          { kind: 'station', text: 'Review', icon: REVIEW_ICON },
          { kind: 'text', text: ' sent work back on ' },
          { kind: 'value', text: '3' },
          { kind: 'text', text: ' tasks' },
        ],
      ],
      share: null,
      proposal: [
        { kind: 'text', text: 'Agree with ' },
        { kind: 'station', text: 'Docs', icon: null },
      ],
      examplesLead: 'Sent back',
    });
    expect(ofLines).toHaveBeenCalledWith([LINE]);
  });

  it('names the task of each example run, and none for a task it does not know', async () => {
    const pattern = usagePattern([
      exampleOf('task_named'),
      exampleOf('task_gone'),
    ]);
    const { views, taskNames } = viewsOf([pattern]);
    const detail = await views.detail(pattern);

    expect(detail.source).toBe('usage');
    expect(
      detail.source === 'usage'
        ? detail.pattern.finding.examples.map((each) => [
            each.runId,
            each.taskTitle,
          ])
        : [],
    ).toEqual([
      ['run_task_named', 'Fix the login form'],
      ['run_task_gone', null],
    ]);
    expect(taskNames).toHaveBeenCalledWith([
      TaskId.of('task_named'),
      TaskId.of('task_gone'),
    ]);
  });

  it('looks up no task names when no finding has an example run', async () => {
    const pattern = usagePattern([]);
    const { views, taskNames } = viewsOf([pattern]);
    const [summary] = await views.summaries([pattern]);

    expect(findingIn(summary).examples).toEqual([]);
    expect(taskNames).not.toHaveBeenCalled();
  });

  it('looks up no task names or icons without a usage pattern', async () => {
    const pattern = aSurfacedPattern('pattern_corrections', NOW);
    const { views, taskNames, ofLines } = viewsOf([pattern]);

    expect(await views.summaries([])).toEqual([]);
    expect(await views.summaries([pattern])).toHaveLength(1);
    expect(taskNames).not.toHaveBeenCalled();
    expect(ofLines).not.toHaveBeenCalled();
  });
});

describe('why a pattern waits for the team (R11-P3-22)', () => {
  it('says why a surfaced pattern the line files no task for waits, and nothing once the line files it', async () => {
    const surfaced = aSurfacedPattern('pattern_code', NOW);
    const lineOf = (files: boolean) =>
      partial<NonNullable<Awaited<ReturnType<LinesPort['line']>>>>({
        files,
        searches: true,
        maxOpen: 3,
        station: partial<MaintainedStation>({ delivers: 'itself' }),
      });

    const [off] = await viewsOf([surfaced], lineOf(false)).views.summaries([
      surfaced,
    ]);
    const [on] = await viewsOf([surfaced], lineOf(true)).views.summaries([
      surfaced,
    ]);

    expect(off.waitingReason).toBe(
      'The line does not file tasks by itself, so it waits for you to file one.',
    );
    expect(on.waitingReason).toBeNull();
  });
});

describe('the outside change a pattern’s search waits on (R11-P2-82)', () => {
  const watching = (
    pullRequest: PullRequestUrl | null,
    searchId: string | null,
  ): Pattern =>
    Pattern.ofCorrection({
      id: PatternId.of('pattern_changelog'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LINE,
      key: 'missing-changelog-entry',
      summary: 'The agent left out the CHANGELOG line.',
      type: 'station',
      member: memberOf('corr_1', 'task_1', NOW),
      surfaces: true,
    })
      .joined(memberOf('corr_2', 'task_1', NOW), true)
      .joined(memberOf('corr_3', 'task_2', NOW), true)
      .outsideChangeLive(
        {
          fingerprint: 'config_scheduled',
          basedOn: 'config_found',
          liveSince: new Date(NOW.getTime() + 60_000),
          pullRequest,
          searchId,
        },
        [],
        null,
        NOW,
      );

  it('credits the search and pull request that changed the config, else a config change', async () => {
    const scheduled = watching(
      PullRequestUrl.of('https://github.com/acme/config/pull/970'),
      '8a64e4bb-91fd-41fc-be6f-4d4363552c2e',
    );
    const byHand = watching(null, null);
    const [ofSearch, ofPerson] = await viewsOf([
      scheduled,
      byHand,
    ]).views.summaries([scheduled, byHand]);

    expect(ofSearch.outsideChange).toEqual({
      pullRequest: 'https://github.com/acme/config/pull/970',
      number: 970,
      searchId: '8a64e4bb-91fd-41fc-be6f-4d4363552c2e',
      liveSince: '2026-11-20T10:01:00.000Z',
      says: 'Watching runs since search 8a64e4bb’s change in #970.',
    });
    expect(ofPerson.outsideChange?.says).toBe(
      'Watching runs since a config change.',
    );
  });

  it('says what fixed it once the runs measured it lower, and nothing once the wait ended without that', async () => {
    const waiting = watching(
      PullRequestUrl.of('https://github.com/acme/config/pull/970'),
      '8a64e4bb-91fd-41fc-be6f-4d4363552c2e',
    );
    const fixed = waiting.outsideChangeMeasured(
      {
        kind: 'helped',
        confidence: 'medium',
        before: { count: 3, runs: 6 },
        after: { count: 0, runs: 300 },
        pValue: null,
        at: NOW,
      },
      NOW,
    );
    const ended = waiting.outsideChangeFollowed(
      { fingerprint: 'config_scheduled', searchId: null, aim: null },
      new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000),
    );
    const [ofFixed, ofEnded] = await viewsOf([fixed, ended]).views.summaries([
      fixed,
      ended,
    ]);

    expect(ofFixed.outsideChange?.says).toBe(
      'Fixed by search 8a64e4bb’s change in #970.',
    );
    expect(ofEnded.outsideChange).toBeNull();
  });
});
