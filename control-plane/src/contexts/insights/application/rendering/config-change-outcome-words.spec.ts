import {
  outcomesCommentOf,
  worseHeadlineOf,
  worsePointsOf,
} from '@insights/application/rendering/config-change-outcome-words';
import { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { MeasureOutcome } from '@insights/domain/services/change-outcome-verdicts';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const measured = (
  shape: Partial<MeasureOutcome> & Pick<MeasureOutcome, 'measure'>,
): MeasureOutcome => ({
  before: 0.5,
  after: 0.5,
  difference: { estimate: 0, low: -0.1, high: 0.1 },
  verdict: 'no-clear-difference',
  uncompared: null,
  currency: null,
  runsBefore: 30,
  runsAfter: 10,
  likeWithLike: true,
  ...shape,
});

const closedWith = (
  measures: readonly MeasureOutcome[],
  baseline: 'previous-config' | 'restored-config' = 'previous-config',
) =>
  ConfigChangeOutcome.rehydrate({
    remeasureAt: null,
    id: ConfigChangeOutcomeId.of('outcome_1'),
    station: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    },
    change: {
      before: ConfigFingerprint.of('a'.repeat(64)),
      after: ConfigFingerprint.of('b'.repeat(64)),
      firstRunId: RunId.of('run_1'),
      tookEffectAt: new Date('2026-11-10T12:00:00.000Z'),
    },
    link: {
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
      commit: null,
      lookups: 0,
      job: null,
    },
    collected: 10,
    closing: {
      at: new Date('2026-11-12T12:00:00.000Z'),
      window: 'closed',
      baseline,
      measures,
    },
    version: 4,
  });

const closed = closedWith([
  measured({ measure: 'follow-ups-per-run', before: 0.4, after: 1.2 }),
  measured({
    measure: 'sent-back-or-held-rate',
    before: 0.1,
    after: 0.6,
    difference: { estimate: 0.5, low: 0.2, high: 0.8 },
    verdict: 'worse',
  }),
  measured({
    measure: 'cost-per-accepted-run',
    before: 1.5,
    after: 1.25,
    currency: 'USD',
    difference: { estimate: -0.25, low: -0.5, high: -0.1 },
    verdict: 'better',
  }),
]);

describe('config change outcome words', () => {
  it('comments one row for each measure, with its values, its interval and its verdict', () => {
    const comment = outcomesCommentOf([
      { outcome: closed, stationName: 'Build' },
    ]);

    expect(comment).toContain(
      'The Build station ran 10 runs on this config. Spotlight compared them with 30 runs on the config before it.',
    );
    expect(comment).toContain(
      '| Follow-ups per run | 0.40 | 1.20 | -0.10 to +0.10 | No clear difference |',
    );
    expect(comment).toContain(
      '| Sent back or held | 10% | 60% | +20% to +80% | Worse |',
    );
    expect(comment).toContain(
      '| Cost per accepted run | 1.50 USD | 1.25 USD | -0.50 USD to -0.10 USD | Better |',
    );
    expect(comment).toContain(
      'Runs are compared by size, small with small and large with large.',
    );
  });

  it('comments a measure it could not compare as not compared, rather than as no clear difference', () => {
    const comment = outcomesCommentOf([
      {
        outcome: closedWith([
          measured({ measure: 'follow-ups-per-run' }),
          measured({ measure: 'sent-back-or-held-rate' }),
          measured({
            measure: 'cost-per-accepted-run',
            before: 1.5,
            after: null,
            difference: null,
            verdict: null,
            uncompared: 'no-accepted-run',
          }),
        ]),
        stationName: 'Build',
      },
    ]);

    expect(comment).toContain(
      '| Cost per accepted run | 1.50 | Unknown | Not compared | Not compared |',
    );
    expect(comment).toContain(
      '- Cost per accepted run is not compared: no run on one side was accepted, so there is no cost per accepted run.',
    );
  });

  it('says in plain words why a quick change could not be compared', () => {
    const tooFew = (measure: MeasureOutcome['measure']) =>
      measured({
        measure,
        difference: null,
        verdict: null,
        uncompared: 'few-runs-before',
        runsBefore: 8,
      });
    const comment = outcomesCommentOf([
      {
        outcome: closedWith([
          tooFew('follow-ups-per-run'),
          tooFew('sent-back-or-held-rate'),
          tooFew('cost-per-accepted-run'),
        ]),
        stationName: 'Code Review',
      },
    ]);

    expect(comment).toContain(
      '- Follow-ups per run is not compared: only 8 runs before the change count, and a comparison needs 10. A run counts only when a person accepted it, sent it back or held it, or its pull request merged. Runs before the change count only when they are the same size as runs after it.',
    );
  });

  it('says a change that brings back an earlier config is compared with that config, also in the notice', () => {
    const reverted = closedWith(
      [
        measured({ measure: 'follow-ups-per-run' }),
        measured({ measure: 'sent-back-or-held-rate' }),
        measured({ measure: 'cost-per-accepted-run' }),
        measured({
          measure: 'asked-a-person-rate',
          before: 0,
          after: 0.5,
          difference: { estimate: 0.5, low: 0.2, high: 0.8 },
          verdict: 'worse',
        }),
        measured({ measure: 'run-time', before: 20_000, after: 26_000 }),
      ],
      'restored-config',
    );

    expect(
      outcomesCommentOf([{ outcome: reverted, stationName: 'Code Review' }]),
    ).toContain(
      'The Code Review station ran 10 runs on this config. This change brings back an earlier config. Spotlight compared them with 30 earlier runs on that config, because too few runs on the config before it count.',
    );
    expect(worsePointsOf(reverted)).toEqual([
      'Asked a person: 0% before, 50% after.',
      '"Before" is 30 earlier runs on the config that this change brings back.',
    ]);
  });

  it('comments every outcome of one pull request in one comment, a superseded one with its partial numbers and no verdict', () => {
    const superseded = ConfigChangeOutcome.rehydrate({
      remeasureAt: null,
      id: ConfigChangeOutcomeId.of('outcome_2'),
      station: { ...closed.station, stationId: StationId.of('station_2') },
      change: closed.change,
      link: closed.link,
      collected: 4,
      closing: {
        at: new Date('2026-11-12T12:00:00.000Z'),
        window: 'superseded',
        baseline: 'previous-config',
        measures: (closed.closing?.measures ?? []).map((each) => ({
          ...each,
          difference: null,
          verdict: null,
          uncompared: 'superseded' as const,
          runsAfter: 4,
        })),
      },
      version: 1,
    });

    const comment = outcomesCommentOf([
      { outcome: closed, stationName: 'Build' },
      { outcome: superseded, stationName: 'Review' },
    ]);

    expect(comment.match(/### Outcome of this config change/g)).toHaveLength(1);
    expect(comment).toContain('#### Build');
    expect(comment).toContain('#### Review');
    expect(comment).toContain(
      '| Sent back or held | 10% | 60% | +20% to +80% | Worse |',
    );
    expect(comment).toContain(
      'The Review station ran 4 of 10 runs on this config before a newer config change took effect. Spotlight gives no verdict.',
    );
    expect(comment).toContain('| Sent back or held | 10% | 60% |\n');
  });

  it('comments and points out runs that ask a person and take longer, in plain shares and times', () => {
    const asking = closedWith([
      measured({ measure: 'follow-ups-per-run', before: 0, after: 0 }),
      measured({ measure: 'sent-back-or-held-rate', before: 0, after: 0 }),
      measured({
        measure: 'cost-per-accepted-run',
        before: 0.1,
        after: 0.15,
        currency: 'USD',
        difference: { estimate: 0.05, low: 0.02, high: 0.07 },
        verdict: 'worse',
      }),
      measured({
        measure: 'asked-a-person-rate',
        before: 0,
        after: 0.9,
        difference: { estimate: 0.9, low: 0.7, high: 1 },
        verdict: 'worse',
      }),
      measured({
        measure: 'run-time',
        before: 20_000,
        after: 264_400,
        difference: { estimate: 244_400, low: 200_000, high: 3_725_000 },
        verdict: 'worse',
      }),
    ]);

    const comment = outcomesCommentOf([
      { outcome: asking, stationName: 'Code Review' },
    ]);

    expect(comment).toContain(
      '| Asked a person | 0% | 90% | +70% to +100% | Worse |',
    );
    expect(comment).toContain(
      '| Run time | 20s | 4m 24s | +3m 20s to +1h 2m | Worse |',
    );
    expect(worsePointsOf(asking)).toEqual([
      'Cost per accepted run: 0.10 USD before, 0.15 USD after.',
      'Asked a person: 0% before, 90% after.',
      'Run time: 20s before, 4m 24s after.',
    ]);
  });

  it('names the pull request in the headline and gives the numbers of each worse measure only', () => {
    expect(worseHeadlineOf(closed, 'Build')).toBe(
      'The Build station got worse after its config change in acme/config#7',
    );
    expect(worsePointsOf(closed)).toEqual([
      'Sent back or held: 10% before, 60% after.',
    ]);
  });
});
