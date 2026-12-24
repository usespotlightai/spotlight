// One webhook delivery that did not reach Spotlight, and how Spotlight finds it in the log that GitHub keeps.
//
//   fails; Spotlight checks the log              // → taken from the log
//   another server answers; Spotlight checks     // → taken from the log
//   Spotlight refuses it; Spotlight checks       // → left
import type { HookDeliveryAttempt } from '@github/application/ports/app-hook-deliveries.port';
import { HookRedeliveries } from '@github/application/services/hook-redeliveries.service';
import { RecoverMissedDeliveries } from '@integrations/application/services/recover-missed-deliveries.service';
import { MissedGitHubDeliveries } from '@integrations/infrastructure/acl/missed-github-deliveries.adapter';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  commentEvent,
  deliveredAs,
  MINUTE_MS,
  SpotlightHearing,
} from './github-deliveries';
import { noting, saying, seen, sequences } from './histories';
import { QUIET } from './pull-requests-in-memory';

type Attempt = 'arrives' | 'is lost' | 'fails' | 'is refused';

type Step =
  | Attempt
  | 'checked'
  | 'checked in vain'
  | 'an hour passes'
  | 'three days pass'
  | 'Spotlight restarts';

// What GitHub logs of an attempt. One that another server answered looks delivered.
const STATUS: Record<Attempt, number> = {
  arrives: 202,
  'is lost': 200,
  fails: 502,
  'is refused': 401,
};

const ATTEMPTS: readonly Attempt[] = [
  'arrives',
  'is lost',
  'fails',
  'is refused',
];

const isAttempt = (step: Step): step is Attempt =>
  (ATTEMPTS as readonly Step[]).includes(step);

const STEPS: readonly Step[] = [
  ...ATTEMPTS,
  'checked',
  'checked in vain',
  'an hour passes',
  'three days pass',
  'Spotlight restarts',
];

const HOUR_MINUTES = 60;

const DAY_MINUTES = 24 * HOUR_MINUTES;

const PASSES: Partial<Record<Step, number>> = {
  'an hour passes': HOUR_MINUTES,
  'three days pass': 3 * DAY_MINUTES,
};

// Each step takes a minute, and some longer.
const minutesOf = (step: Step): number => 1 + (PASSES[step] ?? 0);

const GUID = 'delivery-1';

const COMMENT = commentEvent('created', 'Reads well.');

oracleProperty({
  id: 'github-deliveries-missed',
  law: {
    statement:
      'When Spotlight checks the log, it takes in a delivery whose latest attempt failed in the last three days, or that another server answered in the last hour, unless it has the delivery already. It leaves one that it refused itself. However a delivery comes in, the task is told once.',
    authority:
      "hook-redeliveries.service.ts: 'An answered delivery is checked against the receiver this long after GitHub logged it'; recover-missed-deliveries.service.ts: 'GitHub counts a delivery another server answered as delivered, so only the deliveries held here tell it apart'; hook-redeliveries.service.spec.ts, 'does not ask again for a delivery that Spotlight refused'.",
    limits:
      'One delivery, a first attempt and up to three steps. Not when Spotlight stops trying to read the log, which takes three checks in vain, nor when it asks GitHub to deliver again. No attempt comes after three days, as GitHub keeps no delivery that long.',
  },
  owns: [
    'src/contexts/github/application/services/hook-redeliveries.service.ts#HookRedeliveries.missed',
    'src/contexts/github/application/services/hook-redeliveries.service.ts#HookRedeliveries.answered',
    'src/contexts/integrations/application/services/recover-missed-deliveries.service.ts#RecoverMissedDeliveries.recover',
    'src/contexts/integrations/infrastructure/acl/missed-github-deliveries.adapter.ts#MissedGitHubDeliveries',
  ],
  histories: ATTEMPTS.flatMap((first) =>
    sequences(STEPS, 3)
      .filter(
        (steps) =>
          steps.filter((each) => each === 'checked in vain').length < 3 &&
          !steps.some(
            (each, at) =>
              isAttempt(each) && steps.slice(0, at).includes('three days pass'),
          ),
      )
      .map((steps): readonly Step[] => [first, ...steps, 'checked']),
  ),
  label: (steps) => steps.join('; '),
  resolve: (steps) => steps,
  model: (steps) => {
    let minute = 0;
    let had = false;
    let latest: { attempt: Attempt; at: number } | null = null;
    let lostAt: number | null = null;

    return steps.map((step) => {
      minute += minutesOf(step);

      if (isAttempt(step)) {
        latest = { attempt: step, at: minute };
        had ||= step === 'arrives';
        lostAt = step === 'is lost' ? minute : lostAt;
      }

      if (step === 'checked') {
        const failed =
          latest?.attempt === 'fails' && minute - latest.at <= 3 * DAY_MINUTES;
        const lost = lostAt !== null && minute - lostAt <= HOUR_MINUTES;

        had ||= failed || lost;
      }

      return had ? 1 : 0;
    });
  },
  driver: noting(async (steps, observe) => {
    const spotlight = new SpotlightHearing();
    const log: HookDeliveryAttempt[] = [];
    let readable = true;
    const started = () => {
      const redeliveries = new HookRedeliveries(
        {
          page: () =>
            Promise.resolve({ attempts: [...log].reverse(), next: null }),
          redeliver: () => Promise.resolve(),
          requestOf: () => {
            const { headers, body, raw } = deliveredAs(GUID, COMMENT);

            return readable && raw
              ? Promise.resolve({
                  headers: Object.fromEntries(
                    Object.entries(headers).map(([name, value]) => [
                      name,
                      String(value),
                    ]),
                  ),
                  body,
                  raw,
                })
              : Promise.reject(new Error('GitHub did not answer.'));
          },
        },
        { now: () => spotlight.now, sleep: () => Promise.resolve() },
        { ...QUIET, debug: () => undefined },
        telemetryInMemory(),
      );

      return {
        redeliveries,
        recovering: new RecoverMissedDeliveries(
          new MissedGitHubDeliveries(redeliveries),
          spotlight.deliveries,
          spotlight.accepting,
          { ...QUIET, debug: () => undefined },
        ),
      };
    };
    let server = started();
    const told: number[] = [];

    for (const step of steps) {
      spotlight.pass(minutesOf(step) * MINUTE_MS);

      if (isAttempt(step)) {
        log.push({
          id: `${log.length + 1}`,
          guid: GUID,
          deliveredAt: spotlight.now,
          statusCode: STATUS[step],
        });
      }

      if (step === 'arrives') {
        await spotlight.arrive(GUID, COMMENT);
      }

      if (step === 'Spotlight restarts') {
        server = started();
      }

      if (step === 'checked' || step === 'checked in vain') {
        readable = step === 'checked';
        await server.redeliveries.redeliver();
        await server.recovering.recover();
      }

      await spotlight.tryDue();
      told.push(spotlight.told.own.commented ?? 0);
    }

    observe('told', told);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'a missed delivery is found',
      seen(observations, 'told'),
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
      name: 'the task is told twice',
      law: 'a missed delivery is found',
      history: { enumerated: 0 },
      corrupt: saying('told', [1, 2]),
    },
  ],
});
