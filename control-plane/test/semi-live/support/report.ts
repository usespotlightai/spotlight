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

/**
 * A report with every secret's text taken out, whatever wrote it there: an agent's reasons or proposals could quote a
 * file the session read. A report is written and printed only through this.
 */
export const redacted = (
  report: SemiLiveReport,
  secrets: readonly string[],
): SemiLiveReport => {
  const text = secrets
    .filter((each) => each.length >= 8)
    .reduce(
      (json, secret) => json.split(secret).join('[redacted]'),
      JSON.stringify(report),
    );
  const read: unknown = JSON.parse(text);

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same report, with only string contents changed
  return read as SemiLiveReport;
};

const percent = (rate: number | null): string =>
  rate === null ? 'n/a' : `${Math.round(rate * 100)}%`;

export const summaryOf = (report: SemiLiveReport): string =>
  [
    `semi-live: $${report.spentUsd.toFixed(2)} of $${report.capUsd.toFixed(2)}${report.aborted === null ? '' : ` (aborted: ${report.aborted})`}`,
    ...report.judge.agreement.map(
      (each) =>
        `judge, ${each.side}: ${each.passing} of ${each.judged} passing (${percent(each.rate)}), bar ${each.side === 'accepted' ? '≥' : '≤'} ${percent(each.bar)}: ${each.meetsBar === null ? 'not read' : each.meetsBar ? 'meets it' : 'MISSES it'}${each.enough ? '' : ', TOO FEW judged'}${each.unjudged > 0 ? `, ${each.unjudged} unjudged` : ''}${each.selfReferenced > 0 ? `, ${each.selfReferenced} judged against their own change` : ''}`,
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
