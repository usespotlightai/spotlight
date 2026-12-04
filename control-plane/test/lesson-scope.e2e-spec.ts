import { randomUUID } from 'node:crypto';

import { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import { PatternChangeJudged } from '@maintenance/domain/events/pattern-change-judged.event';
import {
  LESSONS,
  type LessonRepository,
} from '@maintenance/domain/repositories/lesson.repository';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { INestApplication } from '@nestjs/common';
import {
  SEARCH_LESSONS,
  type SearchLessonsPort,
} from '@replays/application/ports/search-lessons.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openApp } from './support/app';

const WORKSPACE = WorkspaceId.of('ws_dop_45');
const TEAM = TeamId.of('team_dop_45');

// A merged prompt change from a search of a line's correction pattern, as the lessons store records it.
const mergedOn = (line: string, summary: string) => {
  const patternId = PatternId.of(randomUUID());
  const pullRequest = `https://github.com/acme/config/pull/${line}`;
  const lesson = Lesson.learned({
    id: LessonId.of(randomUUID()),
    place: {
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LineId.of(line),
      stationId: StationId.of(`${line}_review`),
      scope: 'line',
      kind: 'domain',
      failureMode: 'correction',
      cue: `When runs show: ${summary}`,
      patternId,
    },
    component: 'prompt',
    change: {
      candidateId: randomUUID(),
      hypothesis: 'Telling the agent to rebase on the latest main first.',
      diff: [
        {
          part: 'prompt',
          name: null,
          kind: 'changed',
          was: 'Hand off.',
          now: 'Rebase on the latest main, then hand off.',
        },
      ],
    },
    evidence: {
      source: 'merge',
      ref: pullRequest,
      at: new Date(),
      proposerVisible: true,
      finding: null,
      note: `Merged in ${pullRequest}.`,
    },
    now: new Date(),
  });
  const judged = new PatternChangeJudged(
    patternId,
    WORKSPACE,
    TEAM,
    pullRequest,
    {
      kind: 'helped',
      confidence: 'medium',
      before: { count: 9, runs: 40 },
      after: { count: 1, runs: 40 },
      pValue: 0.01,
      at: new Date(),
    },
  );

  return { lesson, judged };
};

describe('lessons across the lines of a team (DOP-45)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    app = await openApp();
  });

  afterEach(async () => {
    await app.close();
  });

  const briefOf = (line: string) =>
    app.get<SearchLessonsPort>(SEARCH_LESSONS).forSearch({
      workspaceId: WORKSPACE.value,
      teamId: TEAM.value,
      lineId: line,
      stationId: `${line}_review`,
      asks: [],
    });

  it('briefs another line of the team with a line’s lesson once a second line confirmed it', async () => {
    const lessons = app.get<LessonRepository>(LESSONS);
    const learn = app.get(LearnLessons);
    const first = mergedOn(
      'line_a',
      'The agent hands off without rebasing on the latest main',
    );
    const second = mergedOn(
      'line_b',
      'Agent opens the hand-off before rebasing onto latest main',
    );

    await lessons.add(first.lesson);
    await learn.changeJudged(first.judged);

    expect(await briefOf('line_a')).toHaveLength(1);
    expect(await briefOf('line_c')).toEqual([]);

    await lessons.add(second.lesson);
    await learn.changeJudged(second.judged);

    expect(await lessons.find(second.lesson.id)).toMatchObject({
      scope: 'team',
      widenings: [{ from: 'line', to: 'team', confirmedBy: [first.lesson.id] }],
    });

    const other = await briefOf('line_c');

    expect(other).toMatchObject([
      {
        cue: 'When runs show: Agent opens the hand-off before rebasing onto latest main',
        verdict: 'helped',
        confidence: 'medium',
      },
    ]);
    expect(other[0]?.notes).toContain(
      'Widened from its line to its team: 2 lines learned the same independently.',
    );
    // Line a reads its own lesson through the team's, not both.
    expect(await briefOf('line_a')).toHaveLength(1);
  }, 120_000);
});
