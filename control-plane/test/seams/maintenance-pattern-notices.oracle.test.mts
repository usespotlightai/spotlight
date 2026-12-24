// Whether the inbox still shows the notice of a pattern, however late Spotlight tells it.
//
//   an outside change holds its search, then the notice is made  // → open
//   it goes to a search, then the notice is made                 // → resolved
import { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { memberOf } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const FOUND_AT = new Date('2026-11-01T10:00:00.000Z');
const HOUR_MS = 60 * 60_000;

const STEPS = [
  'goes to a search',
  'its search ends',
  'an outside change goes live',
  'the outside change is undone',
  'the outside change helped',
  'dismissed',
  'the inbox is told',
] as const;

type Step = (typeof STEPS)[number];

const surfaced = (): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of('pattern_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: 'out-of-order',
    summary: 'Agents polish out of order',
    type: 'station',
    member: memberOf('c1', 'a', FOUND_AT),
    surfaces: true,
  })
    .joined(memberOf('c2', 'a', FOUND_AT), true)
    .joined(memberOf('c3', 'b', FOUND_AT), true);

const changed = (
  pattern: Pattern,
  step: Exclude<Step, 'the inbox is told'>,
  now: Date,
): Pattern => {
  switch (step) {
    case 'goes to a search':
      return pattern.state === 'surfaced'
        ? pattern.filed({ kind: 'search' }, now)
        : pattern;
    case 'its search ends':
      return pattern.searchEnded('No candidate beat the live config.', now);
    case 'an outside change goes live':
      return pattern.outsideChangeLive(
        {
          fingerprint: `config_${now.getTime()}`,
          basedOn: 'config_found',
          liveSince: now,
          pullRequest: null,
          searchId: null,
        },
        [],
        null,
        now,
      );
    case 'the outside change is undone':
      return pattern.outsideChangeFollowed(
        { fingerprint: 'config_found', searchId: null, aim: null },
        now,
      );
    case 'the outside change helped':
      return pattern.outsideChangeMeasured(
        {
          kind: 'helped',
          confidence: 'medium',
          before: { count: 12, runs: 40 },
          after: { count: 0, runs: 40 },
          pValue: null,
          at: now,
        },
        now,
      );
    case 'dismissed':
      return pattern.state === 'surfaced'
        ? pattern.dismissed(UserId.of('user_1'), now)
        : pattern;
  }
};

oracleProperty({
  id: 'maintenance-pattern-notices',
  law: {
    statement:
      'The notice of a pattern that surfaced stays open until the pattern first goes to a search, is dismissed or resolves, and then stays resolved. A wait on an outside change does not resolve it. When the inbox is told of it late, after any of these, it comes to the same.',
    authority:
      "PatternReactions.onSurfaced: 'The pattern may have settled before its notice was made, its settling then finding no notice'. pattern-notices.adapter.ts: 'the notice of the pattern, which resolves itself once the pattern settles: it is filed, held, dismissed or withdrawn, or the team resolved it'. pattern.aggregate.spec.ts: 'waits a week at most on a scheduled search’s change, and keeps its notice open' and 'surfaces a reverted task fix as one that does not go to the team, so its notice is not shown again'.",
    limits:
      'A pattern about the station config. One about how the team works shows its notice again each time it surfaces, which is not here. The inbox is told in the order things happened.',
  },
  owns: [
    'src/contexts/maintenance/application/events/handlers/pattern-reactions.handler.ts#PatternReactions.onSurfaced',
    'src/contexts/maintenance/application/events/handlers/pattern-reactions.handler.ts#PatternReactions.onSettled',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.keepsNoticeOpen',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.outsideChangeLive',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.outsideChangeFollowed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.outsideChangeMeasured',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'surfaced',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    let place: 'team' | 'search' | 'outside change' | 'over' = 'team';
    let settled = false;

    for (const step of steps) {
      if (step === 'goes to a search' && place === 'team') {
        place = 'search';
        settled = true;
      } else if (step === 'its search ends' && place === 'search') {
        place = 'team';
      } else if (step === 'an outside change goes live' && place === 'team') {
        place = 'outside change';
      } else if (place === 'outside change') {
        if (step === 'the outside change is undone') {
          place = 'team';
        } else if (step === 'the outside change helped') {
          place = 'over';
          settled = true;
        }
      } else if (step === 'dismissed' && place === 'team') {
        place = 'over';
        settled = true;
      }
    }

    return settled ? 'resolved' : 'open';
  },
  driver: noting(async (steps, observe) => {
    let now = FOUND_AT;
    let pattern = surfaced();
    let notice: 'none' | 'open' | 'resolved' = 'none';
    let untold: readonly DomainEvent[] = pattern.pullEvents();
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({
        // One notice for each pattern: a second one about it changes nothing.
        surfaced: async () => {
          notice = notice === 'none' ? 'open' : notice;
        },
        settled: async () => {
          notice = notice === 'none' ? 'none' : 'resolved';
        },
      }),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial<PatternRepository>({ find: async () => pattern }),
      partial({}),
      partial({}),
      partial({}),
    );

    for (const step of [...steps, 'the inbox is told' as const]) {
      now = new Date(now.getTime() + HOUR_MS);

      if (step !== 'the inbox is told') {
        pattern = changed(pattern, step, now);
        untold = [...untold, ...pattern.pullEvents()];
        continue;
      }

      for (const event of untold) {
        if (event instanceof PatternSurfaced) {
          await reactions.onSurfaced(event);
        } else if (event instanceof PatternSettled) {
          await reactions.onSettled(event);
        }
      }

      untold = [];
    }

    observe('notice', notice);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'notice',
      'open until the pattern first settles',
      seen(observations, 'notice'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nobody is told',
      law: 'open until the pattern first settles',
      history: { enumerated: 0 },
      corrupt: saying('notice', 'none'),
    },
  ],
});
