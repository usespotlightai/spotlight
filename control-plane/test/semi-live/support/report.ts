import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SessionRecord } from './claude-code-assist-sessions';
import type { Charge } from './cost-ledger';
import type { JudgedRunResult, SideAgreement } from './judge-agreement';
import type { ProposalResult } from './proposal-quality';

/** One semi-live run, as its JSON report holds it. */
export interface SemiLiveReport {
  readonly startedAt: string;
  readonly endedAt: string;
  readonly capUsd: number;
  readonly spentUsd: number;
  readonly aborted: string | null;
  readonly judge: {
    readonly agreement: readonly SideAgreement[];
    readonly runs: readonly JudgedRunResult[];
    readonly sessions: readonly SessionRecord[];
  };
  readonly proposals: readonly ProposalResult[];
  readonly charges: readonly Charge[];
}

const percent = (rate: number | null): string =>
  rate === null ? 'n/a' : `${Math.round(rate * 100)}%`;

export const summaryOf = (report: SemiLiveReport): string =>
  [
    `semi-live: $${report.spentUsd.toFixed(2)} of $${report.capUsd.toFixed(2)}${report.aborted === null ? '' : ` (aborted: ${report.aborted})`}`,
    ...report.judge.agreement.map(
      (each) =>
        `judge, ${each.side}: ${each.passing} of ${each.judged} passing (${percent(each.rate)}), bar ${each.side === 'accepted' ? '≥' : '≤'} ${percent(each.bar)}: ${each.meetsBar === null ? 'not read' : each.meetsBar ? 'meets it' : 'MISSES it'}${each.unjudged > 0 ? `, ${each.unjudged} unjudged` : ''}`,
    ),
    ...report.proposals.map(
      (each) =>
        `proposal, ${each.line} ${each.station} (${each.cause}): ${each.passes ? 'PASS' : 'FAIL'}, ${each.why}${each.candidate === null ? '' : ` [${each.candidate}]`}, $${each.costUsd.toFixed(2)}`,
    ),
  ].join('\n');

export const writeReport = (root: string, report: SemiLiveReport): string => {
  const file = join(
    root,
    `semi-live-${report.startedAt.replace(/[:.]/g, '-')}.json`,
  );

  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);

  return file;
};
