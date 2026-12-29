// Which runs ran under which config, whatever order they ended in.
//
//   A, B, A        // → three groups, the last A in force again
//   A, B meant but never ran, A  // → A in force all along, with B's run apart
import {
  configInForce,
  fingerprintGroupsNewestFirst,
} from '@insights/domain/services/fingerprint-groups';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { endedRecord, factOf } from '@insights/runs.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const A = ConfigFingerprint.of('a'.repeat(64));
const B = ConfigFingerprint.of('b'.repeat(64));

const KINDS = {
  'ran A': { fingerprint: A, ran: true },
  'ran B': { fingerprint: B, ran: true },
  'meant A': { fingerprint: A, ran: false },
  'meant B': { fingerprint: B, ran: false },
  'no config': { fingerprint: null, ran: true },
} as const;

const NAMES = ['ran A', 'ran B', 'meant A', 'meant B', 'no config'] as const;

type Name = (typeof NAMES)[number];

interface Group {
  readonly config: string | null;
  readonly ran: boolean;
  readonly before: string | null;
  readonly runs: readonly number[];
}

const letter = (fingerprint: string | null): string | null =>
  fingerprint === null ? null : fingerprint === A ? 'A' : 'B';

// Each run joins the group before it when it says nothing new: the config in force for one that ran, and the same
// config that never ran for one that did not.
const groupsOf = (names: readonly Name[]): readonly Group[] => {
  const groups: {
    config: string | null;
    ran: boolean;
    before: string | null;
    runs: number[];
  }[] = [];
  let inForce: string | null = null;

  names.forEach((name, index) => {
    const config = letter(KINDS[name].fingerprint);
    const changes = config !== null && KINDS[name].ran;
    const apart = config !== null && !KINDS[name].ran && config !== inForce;
    const group = apart || changes ? config : inForce;
    const last = groups
      .slice(-1)
      .find((each) => each.ran === !apart && each.config === group);

    if (last) {
      last.runs.unshift(index);
    } else {
      groups.push({
        config: group,
        ran: !apart,
        before: inForce,
        runs: [index],
      });
    }
    inForce = changes ? config : inForce;
  });

  return groups.reverse();
};

oracleProperty({
  id: 'insights-config-groups',
  law: {
    statement:
      'Runs are grouped in the order they started, one group for each time another config took effect. Runs meant for another config that never ran it are a group of their own, and change nothing about the config in force. A run without a config, or of the config in force, stays with the config in force, which holds every run since it last took effect.',
    authority:
      "fingerprint-groups.spec.ts: 'starts a group at every config change in start order, A to B and back to A, whatever order the runs ended in, the newest group first', 'keeps runs meant for another config that never ran it apart, in a group of that config that never ran set against the config in force, and starts the group in force again after them', 'gathers runs before any config run, with none before them, into a group of no config, keeping those meant for a config apart', and 'tallies the config in force over its config interval, a group of another config that never ran between leaving it whole'.",
    limits:
      'One station, with no runs before the listed ones, and no runs that started at the same moment.',
  },
  owns: [
    'src/contexts/insights/domain/services/fingerprint-groups.ts#fingerprintGroupsNewestFirst',
    'src/contexts/insights/domain/services/fingerprint-groups.ts#configInForce',
  ],
  histories: sequences(NAMES, 5),
  label: (names) => names.join(', ') || 'no runs',
  resolve: (names) => names,
  model: (names) => {
    const groups = groupsOf(names);
    const ran = groups.filter((each) => each.ran);
    const newest = ran.find((each) => each.config !== null);
    const others = ran.findIndex((each) => each.config !== newest?.config);

    const held = (others < 0 ? ran : ran.slice(0, others)).flatMap(
      (each) => each.runs,
    );

    return {
      groups: groups.map((each) => ({
        ...each,
        first: Math.min(...each.runs),
      })),
      inForce: newest
        ? { config: newest.config, runs: held, first: Math.min(...held) }
        : null,
    };
  },
  driver: noting((names, observe) => {
    const facts = names.map((name, index) => {
      const { fingerprint, ran } = KINDS[name];
      const startedAt = new Date(Date.UTC(2026, 8, 30, index));

      return factOf(
        endedRecord(`run ${index}`, {
          fingerprint,
          queuedAt: startedAt,
          startedAt,
          // The later it started, the sooner it ended.
          endedAt: new Date(Date.UTC(2026, 9, 9, 9 - index)),
          ending: ran ? 'completed' : 'cancelled',
        }),
      );
    });
    const indexOf = (runId: string) => Number(runId.slice(4));
    const groups = fingerprintGroupsNewestFirst([...facts].reverse());
    const inForce = configInForce(groups);

    observe('groups', {
      groups: groups.map((each) => ({
        config: letter(each.fingerprint),
        ran: each.ran,
        before: letter(each.previous),
        runs: each.records.map((record) => indexOf(record.runId.value)),
        first: indexOf(each.firstRunId.value),
      })),
      inForce: inForce && {
        config: letter(inForce.fingerprint),
        first: indexOf(inForce.firstRunId.value),
        runs: inForce.records.map((record) => indexOf(record.runId.value)),
      },
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'groups',
      'one group for each config that took effect',
      seen(observations, 'groups'),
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
      law: 'one group for each config that took effect',
      history: { enumerated: 1 },
      corrupt: saying('groups', 'nothing'),
    },
  ],
});
