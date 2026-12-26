// What becomes of a trial that is ordered more than once, or withdrawn: at most one per run, and the same answer each time.
//
//   order run 2, its original is deleted, order run 2  // → the same order again
//   order run 2, withdraw run 2, order run 2           // → cannot start: it was withdrawn
//   order run 2, order run 2 as a trial of run 9       // → an error: it already tries run 1
//   order run 2 twice at once                          // → one trial, and both get its order
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { TrialOrdering } from '@work/application/ports/station-trials.port';

import { noting, saying, seen, sequences } from './histories';
import {
  factsOf,
  lineWith,
  orderedBefore,
  ORIGINAL,
  requestOf,
  saidOf,
  START,
  trialsOver,
} from './station-trials';

const STEPS = [
  'order run 2',
  'order run 2 twice at once',
  'order run 2 as a trial of run 9',
  'order run 3',
  'withdraw run 2',
  'withdraw the original',
  'run 2 ends',
  'the original is deleted',
] as const;

type Step = (typeof STEPS)[number];

const RUN: Partial<Record<Step, 'run_2' | 'run_3'>> = {
  'order run 2': 'run_2',
  'order run 2 twice at once': 'run_2',
  'order run 3': 'run_3',
};

type Stands = 'ordered' | 'withdrawn' | 'ended';

// The first order of a run stands for every later one.
const sameAs = (first: TrialOrdering | undefined, later: TrialOrdering) =>
  first === undefined || JSON.stringify(first) === JSON.stringify(later);

const LAWS = {
  said: 'a trial is ordered once, and hears the same each time until it is withdrawn',
  recorded:
    'a trial is withdrawn only while it has not ended, and nothing else is',
} as const;

oracleProperty({
  id: 'work-trial-repeats',
  law: {
    statement:
      'A trial is recorded once for its run, however often it is ordered, also at the same time. Each time the answer is the same, even when the run that it tries is gone by then. Once it was withdrawn, it cannot start any more. Withdrawing does nothing to a trial that has ended, to one that was never ordered, and to a run that is no trial. A run that tries one run cannot try another.',
    authority:
      "station-trials.service.spec.ts: 'answers a repeated order with the order it stored, and refuses an id that tries another run' and 'withdraws a trial that was never queued'. That two orders at once record one trial is the code's own, in StationTrials.recorded.",
    limits:
      'Two trials of one run, up to four steps, with a ledger in memory that records each run once and checks versions, as the database does: that an order is stored and read back whole is not checked. The time of the remotes is not in the stored order. It is read again from the journal of the original, so the answer would change if that journal were deleted; nothing deletes one today. Withdrawing while an order is under way, and whether the run was queued, are not looked at: replays decides these.',
  },
  owns: [
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.order',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.alreadyOrdered',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.recorded',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.withdraw',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'nothing is ordered',
  model: (steps) => {
    const trials = new Map<string, Stands>();
    let deleted = false;
    const said = steps.map((step): readonly string[] => {
      const run = RUN[step];
      const known = trials.get('run_2');

      if (run !== undefined) {
        const stands = trials.get(run);
        const says =
          stands === 'withdrawn'
            ? 'cannot-start'
            : stands === undefined && deleted
              ? 'unknown-run'
              : 'ordered';

        if (stands === undefined && !deleted) {
          trials.set(run, 'ordered');
        }

        return step === 'order run 2 twice at once' ? [says, says] : [says];
      }

      if (step === 'order run 2 as a trial of run 9') {
        return known === undefined
          ? ['unknown-run']
          : ['already tries another run'];
      }
      if (step === 'the original is deleted') {
        deleted = true;
      }
      if (step === 'withdraw run 2' && known === 'ordered') {
        trials.set('run_2', 'withdrawn');
      }
      if (step === 'run 2 ends' && known === 'ordered') {
        trials.set('run_2', 'ended');
      }

      return [];
    });

    return {
      said,
      recorded: [...trials].map(([run, stands]) => ({ run, stands })),
    };
  },
  driver: noting<readonly Step[]>(async (steps, observe) => {
    let deleted = false;
    const firsts = new Map<string, TrialOrdering>();
    const said: (readonly string[])[] = [];
    const over = trialsOver(() => ({
      facts: deleted
        ? null
        : factsOf({
            startedFrom: {
              checkouts: [
                {
                  path: 'api',
                  commit: 'a'.repeat(40),
                },
              ],
            },
          }),
      original: deleted ? null : orderedBefore({}),
      notes: deleted ? null : [],
      pullRequestAt: null,
      live: true,
      candidate: lineWith({ repositories: ['api'] }),
      filesStored: true,
      accepted: false,
      // Nothing deletes a journal.
      readyAt: new Date(START.getTime() + 60_000),
    }));
    const { trials, recorded } = over;
    const order = async (run: string): Promise<string> => {
      const ordering = await trials.order(requestOf(run));

      if (ordering.outcome === 'ordered') {
        if (!sameAs(firsts.get(run), ordering)) {
          return 'another order';
        }
        firsts.set(run, ordering);
      }

      return saidOf(ordering);
    };

    for (const step of steps) {
      switch (step) {
        case 'order run 2':
          said.push([await order('run_2')]);
          break;
        case 'order run 3':
          said.push([await order('run_3')]);
          break;
        case 'order run 2 twice at once':
          said.push(await Promise.all([order('run_2'), order('run_2')]));
          break;
        case 'order run 2 as a trial of run 9':
          try {
            said.push([
              saidOf(
                await trials.order(requestOf('run_2', { basedOn: 'run_9' })),
              ),
            ]);
          } catch (thrown) {
            if (!(thrown instanceof InconsistentStateError)) {
              throw thrown;
            }
            said.push(['already tries another run']);
          }
          break;
        case 'withdraw run 2':
          await trials.withdraw('run_2');
          said.push([]);
          break;
        case 'withdraw the original':
          await trials.withdraw(ORIGINAL.value);
          said.push([]);
          break;
        case 'run 2 ends':
          over.end('run_2');
          said.push([]);
          break;
        case 'the original is deleted':
          deleted = true;
          said.push([]);
          break;
      }
    }

    observe('said', said);
    observe(
      'recorded',
      [...recorded].map(([run, trial]) => ({
        run,
        stands:
          trial.refusedBecause !== null
            ? 'withdrawn'
            : trial.ending
              ? 'ended'
              : 'ordered',
      })),
    );
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('said', LAWS.said, seen(observations, 'said'), expected.said) ??
    differs(
      'recorded',
      LAWS.recorded,
      seen(observations, 'recorded'),
      expected.recorded,
    ) ??
    pass,
  calibrations: [
    {
      name: 'an order that was not made is answered',
      law: LAWS.said,
      history: { enumerated: 0 },
      corrupt: saying('said', [['ordered']]),
    },
    {
      name: 'a trial that was not ordered is recorded',
      law: LAWS.recorded,
      history: { enumerated: 0 },
      corrupt: saying('recorded', [{ run: 'run_2', stands: 'ordered' }]),
    },
  ],
});
