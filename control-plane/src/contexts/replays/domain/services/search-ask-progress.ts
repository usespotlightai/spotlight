import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CalibrationLack } from '@replays/domain/services/calibration-lack';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SignTally } from '@replays/domain/value-objects/candidate-proof';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPickDecline } from '@replays/domain/value-objects/search-pick';
import {
  isCutShort,
  isWithoutAVerdict,
  type SearchCutShort,
  type SearchStopReason,
} from '@replays/domain/value-objects/search-stop-reason';

// How a search ended without a config change for one candidate that a person or a context asked for.
export type SearchEndWithoutChange =
  | {
      readonly kind: 'stopped';
      readonly reason: SearchCutShort;
      // The pattern the search aimed at, with what its seed's replays showed.
      readonly aim: PatternAim | null;
      // What the seed's reading lacked, when it stopped the search uncalibrated.
      readonly calibrationLack?: CalibrationLack | null;
    }
  | {
      readonly kind: 'declined';
      readonly reason: SearchPickDecline;
      readonly stopReason: SearchStopReason | null;
      readonly replayed: boolean;
    }
  | {
      readonly kind: 'inconclusive';
      readonly compared: number;
      readonly stopReason: SearchStopReason | null;
      // The money ran out before enough tasks were compared.
      readonly cutByCeiling?: boolean;
      // Too few new tasks came to gate on within the wait.
      readonly gateShort?: GateShortfall | null;
    }
  | { readonly kind: 'unbriefed'; readonly stopReason: SearchStopReason | null }
  | { readonly kind: 'unanswered' }
  // The agent proposed changes, and the station's file took none of them.
  | { readonly kind: 'unwritable'; readonly reason: string };

// Where the newest search that took the asked candidate is: still searching or picking, proposed a config change (the candidate it picked), or ended without one. Gone when no search took the candidate.
// A pattern search that waits for new tasks to gate its candidates on.
interface GateWait {
  readonly missing: number;
  readonly needed: number;
  readonly until: Date;
}

// Why a gate on new tasks ended without them.
export interface GateShortfall {
  readonly needed: number;
  readonly found: number;
  readonly days: number;
}

export const gateShortfallOf = (search: Search): GateShortfall | null =>
  search.gateShort && search.gate
    ? {
        needed: search.gate.needed,
        found: search.gate.tasks.length,
        days: search.gate.waitDays,
      }
    : null;

const gateShortOf = (
  search: Search,
): { readonly gateShort?: GateShortfall } => {
  const short = gateShortfallOf(search);

  return short ? { gateShort: short } : {};
};

// The best candidate a pick left to a person, with how it did on gate (a).
export interface LeftCandidate {
  readonly searchId: SearchId;
  readonly candidateId: CandidateId;
  readonly name: string;
  readonly gate: SignTally | null;
}

export type SearchAskProgress =
  | { readonly state: 'searching' | 'gone' }
  | ({ readonly state: 'waiting' } & GateWait)
  | {
      readonly state: 'proposed';
      readonly searchId: SearchId;
      readonly candidateId: CandidateId;
    }
  // It proved a fix whose pick waits for another config pull request at the station to merge or close, since it finished (R11-P1-104).
  | { readonly state: 'pick-waiting'; readonly since: Date }
  | {
      readonly state: 'ended';
      readonly end: SearchEndWithoutChange;
      // The signal code of the pattern the search compared on, or null for the station's success.
      readonly comparedOn: string | null;
      readonly left?: LeftCandidate;
    };

// What the asker of a search that ended without a change waits for: a canary, when replay cannot prove a fix; another search later, when the search stopped without a verdict on what it was asked; else the team.
export type SearchEndWaitsFor = 'team' | 'canary' | 'retry';

export const waitsForOf = (end: SearchEndWithoutChange): SearchEndWaitsFor => {
  if (end.kind !== 'stopped') {
    return 'team';
  }
  if (end.reason === 'not-replay-provable') {
    return 'canary';
  }

  return isWithoutAVerdict(end.reason) ? 'retry' : 'team';
};

const progressOf = (search: Search, name: string): SearchAskProgress => {
  const { gate } = search;
  const ended = (
    end: SearchEndWithoutChange,
    left?: LeftCandidate,
  ): SearchAskProgress => ({
    state: 'ended',
    end,
    comparedOn: search.aim?.code ?? null,
    ...(left ? { left } : {}),
  });
  const until = gate?.until ?? null;

  if (search.waitsForGateTasks && gate && until) {
    return {
      state: 'waiting',
      missing: gate.missing,
      needed: gate.needed,
      until,
    };
  }
  if (search.isActive || search.awaitsPick) {
    return { state: 'searching' };
  }

  const { pick, stopReason, gateStoppedFor } = search;

  if (gateStoppedFor !== null) {
    return ended({ kind: 'stopped', reason: gateStoppedFor, aim: search.aim });
  }

  if (pick?.outcome === 'picked') {
    return {
      state: 'proposed',
      searchId: search.id,
      candidateId: pick.candidateId,
    };
  }
  if (search.waitsForPullRequest) {
    return {
      state: 'pick-waiting',
      since: search.pick?.decidedAt ?? search.endedAt ?? search.startedAt,
    };
  }

  if (pick === null) {
    return stopReason !== null && isCutShort(stopReason)
      ? ended({
          kind: 'stopped',
          reason: stopReason,
          aim: search.aim,
          calibrationLack: search.calibrationLack,
        })
      : { state: 'searching' };
  }

  const ask = search.asks.find((each) => each.name.value === name);

  if (ask && !search.briefed(ask)) {
    return ended({ kind: 'unbriefed', stopReason });
  }
  if (ask && !search.agentProposedFor(ask)) {
    const reason = search.unwritableFor(ask);

    return ended(
      reason === null ? { kind: 'unanswered' } : { kind: 'unwritable', reason },
    );
  }
  const replayed = !search.dropped.some((each) => each.name.value === name);

  if (replayed && pick.reason === 'inconclusive') {
    return ended({
      kind: 'inconclusive',
      compared: pick.compared ?? 0,
      stopReason,
      cutByCeiling: search.cutByCeiling,
      ...gateShortOf(search),
    });
  }

  const left = pick.leftToAPerson;
  const proposal = left
    ? search.proposals.find((each) => each.candidateId.equals(left))
    : undefined;

  return ended(
    { kind: 'declined', reason: pick.reason, stopReason, replayed },
    proposal && {
      searchId: search.id,
      candidateId: proposal.candidateId,
      name: proposal.name.value,
      gate:
        pick.proofs?.find((each) =>
          each.candidateId.equals(proposal.candidateId),
        )?.pattern ?? null,
    },
  );
};

export const searchAskProgressOf = (
  searches: readonly Search[],
  name: string,
): SearchAskProgress => {
  const newest = searches
    .filter(
      (each) =>
        each.requested.some((asked) => asked.name.value === name) ||
        each.asks.some((asked) => asked.name.value === name),
    )
    .reduce<Search | null>(
      (found, each) =>
        found === null || each.startedAt.getTime() > found.startedAt.getTime()
          ? each
          : found,
      null,
    );

  return newest ? progressOf(newest, name) : { state: 'gone' };
};
