// When Insights comments on a config pull request: once for each time an outcome of it concludes, and then no more.
//
//   concluded, job, job       // → one comment
//   concluded, two jobs at once  // → one comment
import {
  commentingOn,
  concludedAt,
  openedOnThePullRequest,
  ranUpTo,
} from '@insights/commented-outcomes.fake-spec';
import { configChangeOutcomesOf } from '@insights/config-change-outcomes.fake-spec';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'Build concludes',
  'Review is said to conclude, too early',
  'a job runs',
  'two jobs run at once',
  'Build is deleted',
] as const;

oracleProperty({
  id: 'config-change-comment-requests',
  law: {
    statement:
      'Insights comments once after an outcome with a pull request concludes, however many jobs run, and again once it hears so again. The comment holds only outcomes that concluded. Without a pull request, before an outcome concludes, or once it is deleted, there is no comment.',
    authority:
      "comment-config-change-outcomes.service.spec.ts: 'posts every concluded outcome of one pull request in one comment, one section per station, from a job' and 'posts again when an outcome concludes while its pull request comment is being posted'. config-change-outcome.aggregate.spec.ts: 'opens settled when it knows its pull request, or has no commit to look it up by'.",
    limits: 'Posts that succeed, and one outcome at each of two stations.',
  },
  owns: [
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.concluded',
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.processDue',
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.posted',
    'src/contexts/insights/application/services/comment-config-change-outcomes.service.ts#CommentConfigChangeOutcomes.commented',
  ],
  histories: [true, false].flatMap((onPullRequest) =>
    sequences(STEPS, 4).map((steps) => ({ onPullRequest, steps })),
  ),
  label: ({ onPullRequest, steps }) =>
    `${onPullRequest ? '' : 'no pull request: '}${steps.join('; ') || 'nothing'}`,
  resolve: (history) => history,
  model: ({ onPullRequest, steps }) => {
    const comments: string[][] = [];
    let requested = false;
    let deleted = false;

    for (const step of steps) {
      if (step === 'Build concludes') {
        requested = requested || (onPullRequest && !deleted);
      } else if (step === 'Build is deleted') {
        deleted = true;
      } else if (step !== 'Review is said to conclude, too early') {
        if (requested && !deleted) {
          comments.push(['Build']);
        }
        requested = false;
      }
    }

    return comments;
  },
  driver: noting(async ({ onPullRequest, steps }, observe) => {
    const station = configChangeOutcomesOf({
      now: new Date('2026-11-20T09:00:00.000Z'),
    });

    if (onPullRequest) {
      openedOnThePullRequest(station);
    }
    await ranUpTo(station, 'station_build', OUTCOME_WINDOW_RUNS + 1);
    await ranUpTo(station, 'station_review', 3);

    const { comments, posted } = commentingOn(station);
    const events = concludedAt(station, 'station_build');
    const review = [...station.outcomes.stored.values()].filter(
      (each) => each.station.stationId.value === 'station_review',
    );
    const build = [...station.outcomes.stored.values()].filter(
      (each) => each.station.stationId.value === 'station_build',
    );

    for (const step of steps) {
      switch (step) {
        case 'Build concludes':
          for (const event of events) {
            await comments.concluded(event);
          }
          break;
        case 'Review is said to conclude, too early':
          for (const { id, station: at } of review) {
            await comments.concluded(
              new ConfigChangeOutcomeConcluded(
                id,
                at.workspaceId,
                at.teamId,
                at.stationId,
                false,
              ),
            );
          }
          break;
        case 'a job runs':
          await comments.processDue();
          break;
        case 'two jobs run at once':
          await Promise.all([comments.processDue(), comments.processDue()]);
          break;
        case 'Build is deleted':
          for (const { id } of build) {
            station.outcomes.stored.delete(id.value);
          }
          break;
      }
    }

    observe(
      'comments',
      posted.map(({ body }) =>
        ['Build', 'Review'].filter((name) => body.includes(`#### ${name}`)),
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'comments',
      'once for each time one concludes',
      seen(observations, 'comments'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'once for each time one concludes',
      history: { enumerated: 1 },
      corrupt: saying('comments', 'nothing'),
    },
  ],
});
