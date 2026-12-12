import type { PatternEvidence } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  earlyReadKeyOf,
  RunDigest,
  type RunDigestParts,
  type WastedLookup,
  wastedLookupKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  patternSignalOf,
  type SignalRun,
  showsSignal,
  signalCodeOf,
  signalOfCode,
} from '@maintenance/domain/services/pattern-signal';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import {
  FAILURE_MODES,
  type PatternSignal,
} from '@maintenance/domain/value-objects/failure-mode';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  USAGE_DETECTORS,
  type UsageDetector,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T12:00:00.000Z');

const STATION = StationId.of('station_build');

const BASH_MISSING =
  '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.<…>';

const FAILURE = JSON.stringify(['bash', null, BASH_MISSING]);

const SUBJECTS: Readonly<Record<UsageDetector, string | null>> = {
  'failing-tool-call': FAILURE,
  'retry-loop': JSON.stringify(['Bash', 'npm test']),
  rediscovery: null,
  'wasted-order': 'pair',
  'context-pressure': null,
  'slow-setup': null,
  'cost-outlier': null,
  'unused-skill': 'skill:release-notes',
  'hand-off-bounce': 'station_review',
  'checks-after-hand-over': JSON.stringify(['acme/api', 'npm test']),
  'ineffective-memory': 'memory_1',
};

const README = earlyReadKeyOf({
  kind: 'read',
  tool: 'Read',
  target: 'docs/WRITING.md',
});

const usage = (
  detector: UsageDetector,
  change: Partial<UsageFindingParts> = {},
): PatternEvidence => ({
  source: 'usage',
  detector,
  stationId: STATION,
  settling: null,
  finding: UsageFinding.of({
    detector,
    stationId: STATION,
    subject: SUBJECTS[detector],
    summary: 'Implementation runs fail bash on 11 tasks',
    proposal: null,
    measure: {
      value: 60,
      threshold: 50,
      unit: 'units',
      currency: detector === 'cost-outlier' ? 'USD' : null,
    },
    runs: 11,
    tasks: 11,
    from: NOW,
    to: NOW,
    agentFingerprint: null,
    facts: [],
    examples: [],
    namedTasks: [],
    targets: detector === 'rediscovery' ? [README] : [],
    ...change,
  }),
});

const digest = (change: Partial<RunDigestParts> = {}, attempt = 1): RunDigest =>
  RunDigest.of({
    runId: RunId.of('run_1'),
    attempt,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    taskId: TaskId.of('task_1'),
    recordedAt: NOW,
    state: 'digested',
    shape: DIGEST_SHAPE,
    failures: [],
    droppedKinds: 0,
    loops: [],
    droppedLoopKinds: 0,
    setup: null,
    earlyReads: {
      reads: [],
      droppedReads: 0,
      changed: true,
      calls: 0,
      cost: null,
    },
    wastedLookups: { pairs: [], droppedPairs: 0 },
    digestedAt: NOW,
    ...change,
  });

const run = (change: Partial<SignalRun> = {}): SignalRun => ({
  run: { runId: RunId.of('run_1'), taskId: TaskId.of('task_1'), beganAt: NOW },
  digests: [digest()],
  context: null,
  cost: null,
  ...change,
});

const bashFailure = {
  tool: 'bash',
  command: null,
  errorKind: BASH_MISSING,
  errorLine: 'Error: No such tool available: bash',
  calls: 1,
  at: NOW,
  output: null,
  stepsAfter: 6,
  costAfter: null,
};

const loop = (longest: number) => ({
  tool: 'Bash',
  command: 'npm test',
  input: 'npm test',
  inputKey: 'npm test',
  occurrences: 1,
  longest,
  calls: longest,
  at: NOW,
  cost: null,
});

const PAIR: WastedLookup = {
  lookupKind: 'search',
  lookupTool: 'Grep',
  lookupTarget: 'createIncident',
  lookupStep: 2,
  laterTool: 'Read',
  laterKey: 'src/incidents.ts',
  laterStep: 5,
  calls: 1,
  cost: null,
  example: 'grep createIncident',
};

const ID = PatternId.of('pattern_1');

describe('the per-run signal of a pattern', () => {
  it('gives every replay-observable usage mode a signal, and says why the others have none', () => {
    for (const detector of USAGE_DETECTORS) {
      const defined = patternSignalOf({
        id: ID,
        summary: 's',
        evidence: usage(detector),
      });
      const rule = FAILURE_MODES[detector];

      expect(defined).toMatchObject(
        rule.gate === 'no'
          ? { observable: false, why: rule.why }
          : { observable: true, gate: rule.gate, signal: { mode: detector } },
      );
    }
  });

  it('says a run that calls gh pr create does not open the pull request through Spotlight (R11-P3-22)', () => {
    const subject = JSON.stringify([
      'Bash',
      'gh pr create',
      'To get started with GitHub CLI, please run: gh auth login',
    ]);

    expect(
      patternSignalOf({
        id: ID,
        summary: 's',
        evidence: usage('failing-tool-call', { subject }),
      }),
    ).toMatchObject({
      signal: { mode: 'failing-tool-call', failure: subject },
      shows:
        'The run does not open the pull request through Spotlight: it calls gh pr create, and the call fails with: To get started with GitHub CLI, please run: gh auth login',
    });
  });

  it('keys a failing tool call on its error signature, and says so in words', () => {
    expect(
      patternSignalOf({
        id: ID,
        summary: 's',
        evidence: usage('failing-tool-call'),
      }),
    ).toEqual({
      observable: true,
      gate: 'yes',
      signal: { mode: 'failing-tool-call', failure: FAILURE },
      shows:
        'The run calls bash, and the call fails with: Error: No such tool available: bash. Tool names are case-sensitive: call Bash …',
    });
  });

  it('marks slow setup and cost outliers as conditional, and takes their bar from the finding', () => {
    expect(
      patternSignalOf({
        id: ID,
        summary: 's',
        evidence: usage('cost-outlier'),
      }),
    ).toMatchObject({
      gate: 'conditional',
      signal: { mode: 'cost-outlier', amount: 50, currency: 'USD' },
    });
    expect(
      patternSignalOf({ id: ID, summary: 's', evidence: usage('slow-setup') }),
    ).toMatchObject({
      gate: 'conditional',
      signal: { mode: 'slow-setup', percent: 50 },
    });
  });

  it('judges a correction pattern on a claim made from its summary, which a run that skips the work fails too, once the judge is stable on it', () => {
    expect(
      patternSignalOf({
        id: ID,
        summary: 'The agent leaves the RUNBOOK describing the old behavior',
        evidence: { source: 'corrections', members: [], historyCheck: null },
      }),
    ).toMatchObject({
      observable: true,
      gate: 'judge-stable',
      signal: {
        mode: 'judged-claim',
        claim:
          "The run does the work its task asks for, without this mistake people kept correcting in this station's work: The agent leaves the RUNBOOK describing the old behavior",
        pattern: 'pattern_1',
      },
    });
  });

  it.each([
    [['agent', 'agent'], 'a review station of the line'],
    [['person', 'agent'], 'people and a review station of the line'],
    [['person'], 'people'],
  ] as const)(
    'names who kept correcting in its claim, from who made the corrections: %j (R11-P3-6)',
    (makers, who) => {
      const members = makers.map((by, index) => ({
        correctionId: CorrectionId.of(`corr_${index}`),
        taskId: TaskId.of(`task_${index}`),
        stationId: StationId.of('station_build'),
        at: new Date('2026-12-01T00:00:00.000Z'),
        by,
      }));

      expect(
        patternSignalOf({
          id: ID,
          summary: 'The agent leaves its branch unrebased',
          evidence: { source: 'corrections', members, historyCheck: null },
        }),
      ).toMatchObject({
        signal: {
          claim: `The run does the work its task asks for, without this mistake ${who} kept correcting in this station's work: The agent leaves its branch unrebased`,
        },
      });
    },
  );

  it('shows a failing tool call only on the same error signature, in any attempt', () => {
    const signal: PatternSignal = {
      mode: 'failing-tool-call',
      failure: FAILURE,
    };

    expect(
      showsSignal(
        signal,
        run({ digests: [digest(), digest({ failures: [bashFailure] }, 2)] }),
      ),
    ).toBe(true);
    expect(
      showsSignal(
        signal,
        run({
          digests: [digest({ failures: [{ ...bashFailure, tool: 'Bash' }] })],
        }),
      ),
    ).toBe(false);
  });

  it('shows a retry loop only at k calls in a row or more', () => {
    const signal: PatternSignal = {
      mode: 'retry-loop',
      loop: JSON.stringify(['Bash', 'npm test']),
      k: 4,
    };

    expect(
      showsSignal(signal, run({ digests: [digest({ loops: [loop(4)] })] })),
    ).toBe(true);
    expect(
      showsSignal(signal, run({ digests: [digest({ loops: [loop(3)] })] })),
    ).toBe(false);
  });

  it('shows rediscovery and a wasted order on the reads and steps the pattern names', () => {
    const early = {
      reads: [
        {
          kind: 'read' as const,
          tool: 'Read',
          target: 'docs/WRITING.md',
          calls: 1,
          firstStep: 1,
        },
      ],
      droppedReads: 0,
      changed: true,
      calls: 1,
      cost: null,
    };

    expect(
      showsSignal(
        { mode: 'rediscovery', reads: [README] },
        run({ digests: [digest({ earlyReads: early })] }),
      ),
    ).toBe(true);
    expect(showsSignal({ mode: 'rediscovery', reads: [README] }, run())).toBe(
      false,
    );
    expect(
      showsSignal(
        { mode: 'wasted-order', pair: wastedLookupKeyOf(PAIR) },
        run({
          digests: [
            digest({ wastedLookups: { pairs: [PAIR], droppedPairs: 0 } }),
          ],
        }),
      ),
    ).toBe(true);
  });

  it('measures context, setup and cost against the bar of the signal', () => {
    expect(
      showsSignal(
        { mode: 'context-pressure', share: 0.6 },
        run({
          context: { tokens: 130_000, window: 200_000, overflowed: false },
        }),
      ),
    ).toBe(true);
    expect(
      showsSignal(
        { mode: 'context-pressure', share: 0.6 },
        run({
          context: { tokens: 100_000, window: 200_000, overflowed: false },
        }),
      ),
    ).toBe(false);
    expect(
      showsSignal(
        { mode: 'slow-setup', percent: 50 },
        run({
          digests: [
            digest({ setup: { setupMs: 60_000, wallMs: 100_000, steps: [] } }),
          ],
        }),
      ),
    ).toBe(true);
    expect(
      showsSignal(
        { mode: 'cost-outlier', amount: 0.5, currency: 'USD' },
        run({ cost: { amount: 0.4, currency: 'USD' } }),
      ),
    ).toBe(false);
  });

  it('tells nothing from a run it cannot read, nor a judged claim from the journal', () => {
    const unread = run({
      digests: [
        digest({ state: 'unreadable', earlyReads: null, wastedLookups: null }),
      ],
    });

    expect(
      showsSignal({ mode: 'failing-tool-call', failure: FAILURE }, unread),
    ).toBeNull();
    expect(
      showsSignal({ mode: 'context-pressure', share: 0.6 }, run()),
    ).toBeNull();
    expect(
      showsSignal(
        { mode: 'cost-outlier', amount: 0.5, currency: 'USD' },
        run({ cost: { amount: 9, currency: 'EUR' } }),
      ),
    ).toBeNull();
    expect(
      showsSignal({ mode: 'judged-claim', claim: 'c', pattern: 'p' }, run()),
    ).toBeNull();
  });

  it('calls a run with an attempt it cannot read clear only when no attempt shows the pattern', () => {
    const signal: PatternSignal = {
      mode: 'failing-tool-call',
      failure: FAILURE,
    };
    const unreadable = digest(
      { state: 'unreadable', earlyReads: null, wastedLookups: null },
      2,
    );

    expect(
      showsSignal(signal, run({ digests: [digest(), unreadable] })),
    ).toBeNull();
    expect(
      showsSignal(
        signal,
        run({ digests: [digest({ failures: [bashFailure] }), unreadable] }),
      ),
    ).toBe(true);
  });

  it('counts an overflowed run as full, and a run that changed nothing as no rediscovery evidence', () => {
    expect(
      showsSignal(
        { mode: 'context-pressure', share: 0.6 },
        run({ context: { tokens: null, window: null, overflowed: true } }),
      ),
    ).toBe(true);
    expect(
      showsSignal(
        { mode: 'rediscovery', reads: [README] },
        run({
          digests: [
            digest({
              earlyReads: {
                reads: [],
                droppedReads: 0,
                changed: false,
                calls: 0,
                cost: null,
              },
            }),
          ],
        }),
      ),
    ).toBeNull();
  });

  it('travels as a code that reads back as the same signal, and refuses any other text', () => {
    const signals: PatternSignal[] = [
      { mode: 'failing-tool-call', failure: FAILURE },
      { mode: 'retry-loop', loop: 'l', k: 3 },
      { mode: 'rediscovery', reads: [README] },
      { mode: 'wasted-order', pair: 'p' },
      { mode: 'context-pressure', share: 0.6 },
      { mode: 'slow-setup', percent: 50 },
      { mode: 'cost-outlier', amount: 0.5, currency: 'USD' },
      { mode: 'judged-claim', claim: 'c', pattern: 'p' },
    ];

    for (const signal of signals) {
      expect(signalOfCode(signalCodeOf(signal))).toEqual(signal);
    }
    for (const code of [
      'not json',
      '[]',
      '{"mode":"unused-skill"}',
      '{"mode":"retry-loop","loop":"l","k":0}',
      '{"mode":"rediscovery","reads":[]}',
    ]) {
      expect(signalOfCode(code)).toBeNull();
    }
  });
});
