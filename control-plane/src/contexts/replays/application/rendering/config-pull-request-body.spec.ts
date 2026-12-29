import type { TaskRow } from '@replays/application/dto/task-rows.dto';
import {
  ConfigPullRequestBody,
  type ConfigPullRequestFacts,
} from '@replays/application/rendering/config-pull-request-body';
import { calibratedWithCaveat } from '@replays/application/rendering/skip-advice';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

const row = (title: string | null, over: Partial<TaskRow> = {}): TaskRow => ({
  taskId: `task_${title}`,
  originalRunId: `run_${title}`,
  title,
  regressed: false,
  live: { result: 'succeeded', successRate: 1, reason: 'Checks passed.' },
  candidate: {
    result: 'succeeded',
    successRate: 1,
    reason: 'Judge passed it: The queue drains in order.',
  },
  ...over,
});

const FACTS = {
  objective: 'success' as SearchObjective,
  stationKey: 'build',
  lineKey: 'delivery',
  candidateName: 'in-order',
  hypothesis: 'Ask @octocat to merge.\n```\n## Injected\n```',
  unchecked: ['effort'],
  drifted: [],
  changes: [
    {
      part: 'prompt',
      name: null,
      kind: 'changed' as const,
      was: 'Build it.',
      now: 'Build it, then drain the queue.\nKeep the order.',
    },
    {
      part: 'effort',
      name: null,
      kind: 'changed' as const,
      was: 'low',
      now: 'high',
    },
  ],
  candidate: {
    searchScore: 0.8,
    searchInterval: { low: 0.6, high: 0.95 },
    heldOutScore: 0.5,
    heldOutInterval: null,
    costPerRun: 0.12,
  },
  seed: {
    searchScore: 0.6,
    searchInterval: null,
    heldOutScore: null,
    heldOutInterval: null,
    costPerRun: 0.2,
  },
  currency: 'USD',
  searchedTasks: 7,
  heldOutTasks: 3,
  regressions: { searched: 1, heldOut: 0, total: 1 } as {
    searched: number | null;
    heldOut: number | null;
    total: number | null;
  },
  maxRegressions: null as number | null,
  exceedsRegressionLimit: false,
  limitSizedToNoise: false,
  gains: {
    searched: {
      gain: 0.2,
      low: -0.02,
      high: 0.41,
      significance: 'within-noise' as const,
      minGain: 0.05,
      tasks: 7,
    },
    heldOut: null,
  },
  pairs: {
    searched: null as { wins: number; losses: number; ties: number } | null,
    heldOut: null as { wins: number; losses: number; ties: number } | null,
  },
  overfit: null,
  heldOutPending: false,
  tasks: {
    heldOut: [
      row('Drain on restart'),
      row('Keep | the order', {
        regressed: true,
        candidate: {
          result: 'failed',
          successRate: 0,
          reason: 'Checks failed: npm test.',
        },
      }),
    ],
    searched: [row(null)],
  },
  search: {
    trigger: 'alert' as const,
    iterations: 3,
    reflections: 1,
    maxIterations: 3,
    perIteration: 2,
    spent: 1.5,
    spentBeyondCeiling: 0,
    ceiling: 5,
    agent: { harness: 'claude-code', model: 'opus', effort: null },
    setRuns: 12,
    refreshedAt: new Date('2026-10-27T08:00:00.000Z'),
    spread: 0.06,
    discordance: null,
    minGain: 0.05,
  },
  found: [
    '“Drain on restart”: the cause is the judge. Update the judge’s claims.',
  ],
  checks: {
    hiding: [],
    observability: {
      changes: [
        {
          measure: 'tool-errors' as const,
          tasks: 4,
          seed: 6,
          candidate: 5,
          cut: false,
        },
      ],
      outcomeUnchanged: false,
      flagged: false,
    },
  },
  proof: null as CandidateProof | null,
  forCanary: null as ConfigPullRequestFacts['forCanary'],
};

describe('ConfigPullRequestBody', () => {
  it('says which cheaper models a cost search tried, one short sentence each (R11-P2-75)', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      ladder: [
        { model: 'claude-haiku-5-5', state: 'failed' },
        { model: 'claude-sonnet-5-5', state: 'passed' },
      ],
    });

    expect(body).toContain(
      [
        '## Models tried',
        '',
        'The search tried cheaper models one at a time, cheapest first.',
        '',
        "- `claude-haiku-5-5`: didn't pass.",
        '- `claude-sonnet-5-5`: passed.',
      ].join('\n'),
    );
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain('## Models tried');
  });

  it('fences the agent’s hypothesis in a fence longer than any backtick run in it', () => {
    const body = ConfigPullRequestBody.of(FACTS);

    expect(body).toContain(
      '````text\nAsk @octocat to merge.\n```\n## Injected\n```\n````',
    );
    expect(body).toContain(
      '| Succeeded on the 7 searched tasks | 80% (60–95%) | 60% |',
    );
    expect(body).toContain('`effort`');
    expect(body).not.toContain('Spotlight](');
    expect(body).not.toMatch(/https?:\/\//);
  });

  it('lists the gate statistics under Gates, and leaves the section out without them', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      objective: 'pattern',
      proof: {
        candidateId: CandidateId.of('fix'),
        pattern: {
          ...signTestOf({ wins: 6, losses: 0, ties: 0 }, 1),
          searchedDrop: 1,
          heldOutDrop: 1,
          fitted: false,
        },
        control: catastropheBoundOf(
          Array.from({ length: 8 }, () => ({ candidate: 1, baseline: 1 })),
          controlSizingOf(0.107, 0.25, TWO_A_SIDE),
        ),
      },
    });

    expect(body).toContain(
      '## Gates\n\n- Gate (a), the pattern on the held-out tasks: 6 wins, 0 losses, 0 ties; one-sided sign test p = 0.016 against α = 0.05: passed.\n- Gate (b), success on 8 control tasks:',
    );
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain('## Gates');
  });

  describe('a change proposed for a pattern no replay can show', () => {
    const SHOWS = 'The station never loads the skill release-notes';
    const proposed = (
      route: NonNullable<ConfigPullRequestFacts['forCanary']>['route'],
      over: Partial<ConfigPullRequestFacts> = {},
    ): string =>
      ConfigPullRequestBody.of({
        ...FACTS,
        objective: 'pattern',
        forCanary: { shows: SHOWS, route },
        ...over,
      });

    it('says its canary runs and when it should decide', () => {
      const body = proposed({ kind: 'canary', days: 9 });

      expect(body).toContain(
        `Spotlight proposes it for a canary. No replay can prove a fix for the pattern it was asked to fix (${SHOWS})`,
      );
      expect(body).toContain('which should decide in about 9 days');
      expect(body).not.toContain('Spotlight picked it because');
    });

    it('says replays here cannot prove a low-risk change, so its canary does (R11-P2-61)', () => {
      const body = ConfigPullRequestBody.of({
        ...FACTS,
        objective: 'pattern',
        forCanary: {
          shows: SHOWS,
          route: { kind: 'canary', days: 9 },
          replaysUntrusted: true,
        },
      });

      expect(body).toContain(
        "Spotlight proposes it for a canary. Replays here don't track live work, so they can't prove this low-risk change, which only removes skills or tools no run used. Spotlight now runs it as a canary",
      );
    });

    it('recommends merging an unused skill’s removal when no canary could decide, and says what follows the merge (DOP-16)', () => {
      const removal = {
        changes: [
          {
            part: 'skill',
            name: 'small-pull-requests',
            kind: 'removed' as const,
            was: null,
            now: null,
          },
        ],
      };
      const suggested = proposed(
        { kind: 'unused-removal', days: 60, onPass: 'suggest' },
        removal,
      );

      expect(suggested).toContain(
        'Spotlight recommends merging it: it removes an unused skill, `small-pull-requests`, which no run used over the evidence window, and its loss in success on the station',
      );
      expect(suggested).toContain(
        "No canary runs: at this station's volume one would need about 60 days to decide, longer than the line's canary window.",
      );
      expect(suggested).toContain('Spotlight does not merge it by itself');
      expect(suggested).toContain('proposes a revert if that gets worse');
      expect(suggested).not.toContain('runs it as a canary');
      expect(
        proposed(
          { kind: 'unused-removal', days: null, onPass: 'merge' },
          removal,
        ),
      ).toContain('Spotlight merges it once it opens');
    });

    it('says what the seed showed when a quiet station’s seed sent the pattern on to a canary (DOP-59)', () => {
      const body = proposed(
        { kind: 'person', because: 'undecidable', days: null },
        {
          forCanary: {
            shows: SHOWS,
            route: { kind: 'person', because: 'undecidable', days: null },
            seeded: 'The live config’s replays showed the pattern in 1 of 4.',
          },
        },
      );

      expect(body).toContain(
        `No replay can prove a fix for the pattern it was asked to fix (${SHOWS}) at this station's volume. The live config’s replays showed the pattern in 1 of 4. Too few new tasks come here in time`,
      );
      expect(body).not.toContain('replayed the change only on');
    });

    it('says no canary runs and asks a person to judge any other change (DOP-16)', () => {
      const undecidable = proposed({
        kind: 'person',
        because: 'undecidable',
        days: null,
      });

      expect(undecidable).toContain(
        'Spotlight proposes it for a person to judge.',
      );
      expect(undecidable).toContain(
        "No canary runs: at this station's volume one would need over a year to decide",
      );
      expect(undecidable).toContain('Judge the change yourself');
      expect(undecidable).not.toContain('canary on a share');
      expect(
        proposed({ kind: 'person', because: 'canary-off', days: null }),
      ).toContain('No canary runs: the line runs no canaries at this station');
      expect(
        proposed({ kind: 'person', because: 'other-commit', days: 9 }),
      ).toContain('No canary runs: the latest commit of this pull request');
    });
  });

  it('says too few held-out tasks could tell, for a change that goes to a canary or a person only for that (R10-31)', () => {
    const untold = {
      candidateId: CandidateId.of('fix'),
      pattern: null,
      control: catastropheBoundOf(
        [{ candidate: 1, baseline: 1 }],
        controlSizingOf(0.107, 0.25, TWO_A_SIDE),
      ),
    };
    const canary = ConfigPullRequestBody.of({
      ...FACTS,
      proof: untold,
      forCanary: { shows: null, route: { kind: 'canary', days: 9 } },
    });
    const person = ConfigPullRequestBody.of({
      ...FACTS,
      proof: untold,
      forCanary: {
        shows: null,
        route: { kind: 'person', because: 'canary-off', days: null },
      },
    });

    expect(canary).toContain(
      "Spotlight proposes it for a canary. Not enough held-out tasks to tell whether it lowers the station's success. Spotlight now runs it as a canary",
    );
    expect(person).toContain(
      "Spotlight proposes it for a person to judge. Not enough held-out tasks to tell whether it lowers the station's success. No canary runs",
    );
    expect(canary).not.toContain('Spotlight picked it because');
    // A pattern only a canary proves keeps its own reason, though its control is underpowered too.
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        proof: untold,
        forCanary: {
          shows: 'the pattern',
          route: { kind: 'canary', days: 9 },
        },
      }),
    ).toContain(
      'No replay can prove a fix for the pattern it was asked to fix (the pattern)',
    );
  });

  it('shows a skill or tool added or removed whole as added or removed, not as values (DOP-17)', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      changes: [
        {
          part: 'skill',
          name: 'small-pull-requests',
          kind: 'removed',
          was: null,
          now: null,
        },
        { part: 'tool', name: 'bash', kind: 'added', was: null, now: null },
        {
          part: 'repository',
          name: 'acme/api',
          kind: 'removed',
          was: 'npm ci',
          now: null,
        },
        {
          part: 'judge',
          name: 'claims',
          kind: 'changed',
          was: null,
          now: null,
        },
        {
          part: 'memories',
          name: null,
          kind: 'changed',
          was: 'on',
          now: 'off',
        },
      ],
    });

    expect(body).toContain('- `skill` · small-pull-requests: removed\n');
    expect(body).toContain('- `tool` · bash: added\n');
    expect(body).toContain(
      '- `repository` · acme/api: removed, was `npm ci`\n',
    );
    expect(body).toContain('- `judge` · claims: changed\n');
    expect(body).toContain('- `memories`: `on` → `off`');
    expect(body).not.toContain('not set → not set');
  });

  it('says why Spotlight picked the candidate, after the objective of the search', () => {
    const success = ConfigPullRequestBody.of(FACTS);
    const cost = ConfigPullRequestBody.of({ ...FACTS, objective: 'cost' });

    expect(success).toContain(
      'Spotlight picked it because it did better than the live config on the held-out tasks.',
    );
    expect(cost).toContain(
      'Spotlight picked it because it costs less per run than the live config and succeeds as often on the held-out tasks, within noise.',
    );
    expect(cost).not.toContain('did better');
  });

  it('says a fix for a pattern of corrections was picked on the judge’s mark of its claim, and that the corrections are compared after the merge', () => {
    const judged = ConfigPullRequestBody.of({
      ...FACTS,
      objective: 'pattern',
      judgedClaim: 'The run does the work without @leaving the RUNBOOK stale.',
      claimMarks: 1,
    });

    expect(judged).toContain(
      'Spotlight picked it because the same mistake kept being corrected at this station, and a judge, marking every replayed run on whether it makes that mistake, found it on significantly fewer of the pattern’s new tasks than with the live config.',
    );
    expect(judged).not.toContain('twice');
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        objective: 'pattern',
        judgedClaim: 'The run does the work without leaving the RUNBOOK stale.',
        claimMarks: 2,
      }),
    ).toContain(
      'a judge, marking every replayed run twice on whether it makes that mistake, found it on significantly fewer of the pattern’s new tasks than with the live config, counting only the runs where both marks agreed.',
    );
    expect(judged).toContain(
      'After the merge, Spotlight compares how often this mistake is corrected at the station before and after it.',
    );
    expect(judged).toContain('without @\u200bleaving the RUNBOOK stale');
    expect(
      ConfigPullRequestBody.of({ ...FACTS, objective: 'pattern' }),
    ).not.toContain('a judge, marking');
  });

  it('says a narrow pattern can take the whole verdict window to confirm after the merge (DOP-28)', () => {
    const wait =
      'Narrow patterns can take up to 28 days to confirm, because the check counts every run at the station; the gate already proved it on the affected tasks before the merge.';

    expect(
      ConfigPullRequestBody.of({ ...FACTS, objective: 'pattern' }),
    ).toContain(
      `After the merge, Spotlight watches live runs to confirm the fix. ${wait}`,
    );
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        objective: 'pattern',
        judgedClaim: 'The run keeps the RUNBOOK current.',
      }),
    ).toContain(wait);
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain('Narrow patterns');
  });

  it('says when the gain over the live config is within noise, and when it is real', () => {
    expect(ConfigPullRequestBody.of(FACTS)).toContain(
      'On the searched tasks the difference, +20 points (−2 to +41), is within noise: it is not clearly more than the 5-point gain the line counts as real.',
    );
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        gains: {
          searched: null,
          heldOut: {
            ...FACTS.gains.searched,
            low: 0.1,
            significance: 'better',
          },
        },
      }),
    ).toContain(
      'On the held-out tasks it gained +20 points (+10 to +41) on the live config, more than the 5-point gain the line counts as real.',
    );
  });

  it('warns when the picked candidate gained only on the tasks the search could see, and only then', () => {
    const marked = ConfigPullRequestBody.of({
      ...FACTS,
      gains: {
        searched: { ...FACTS.gains.searched, low: 0.1, significance: 'better' },
        heldOut: {
          gain: -0.03,
          low: -0.2,
          high: 0.12,
          significance: 'within-noise',
          minGain: 0.05,
          tasks: 6,
        },
      },
      overfit: 'likely',
    });

    expect(marked).toContain(
      'Its gain showed only on the tasks the search could see: +20 points on the searched tasks, but −3 points on the held-out tasks the search never showed its agent.',
    );
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain(
      'Its gain showed only on the tasks the search could see',
    );
  });

  it('says when too few held-out tasks were scored to tell whether the gain carries over', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      gains: {
        searched: { ...FACTS.gains.searched, low: 0.1, significance: 'better' },
        heldOut: {
          gain: 0,
          low: -0.5,
          high: 0.5,
          significance: 'within-noise',
          minGain: 0.05,
          tasks: 3,
        },
      },
      overfit: 'too-few-held-out',
    });

    expect(body).toContain(
      'It gained +20 points on the searched tasks, but only 3 held-out tasks scored on both sides, too few to tell whether the gain also shows on tasks the search never showed its agent.',
    );
    expect(body).not.toContain(
      'Its gain showed only on the tasks the search could see',
    );
  });

  it('says the held-out result was still pending when the pull request opened, so the warning could not be checked', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      candidate: { ...FACTS.candidate, heldOutScore: null },
      regressions: { searched: 1, heldOut: null, total: 1 },
      gains: {
        searched: { ...FACTS.gains.searched, low: 0.1, significance: 'better' },
        heldOut: null,
      },
      heldOutPending: true,
    });

    expect(body).toContain(
      'Its held-out replay had not finished when this pull request opened, so Spotlight could not yet check whether its gain also shows on the held-out tasks the search never showed its agent.',
    );
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain(
      'Its held-out replay had not finished',
    );
  });

  it('defuses a mention outside the fence', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      candidateName: '@team',
      hypothesis: null,
    });

    expect(body).not.toMatch(/(^|[^​])@team(?!​)/);
    expect(body).toContain('@​team');
  });

  it('says how the change fared side by side against the live config’s, where it was compared so', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      pairs: { searched: { wins: 4, losses: 1, ties: 2 }, heldOut: null },
    });

    expect(body).toContain(
      "Set side by side with the live config's change on the searched tasks, without the judge knowing which was which, its change was better on 4 tasks, worse on 1 task and as good on 2 tasks.",
    );
    expect(body).not.toContain('on the held-out tasks, without the judge');
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain('side by side');
  });

  it('warns when the candidate regressed on more tasks than the line’s regression limit, and only then', () => {
    const over = ConfigPullRequestBody.of({
      ...FACTS,
      regressions: { searched: 2, heldOut: 1, total: 3 },
      maxRegressions: 2,
      exceedsRegressionLimit: true,
    });

    expect(over).toContain(
      "Against the live config it regressed on 3 tasks, over the line's regression limit of 2 (`max_regressions`), so weigh that before merging.",
    );
    expect(over).toContain(
      'Against the live config it regressed on 2 of 7 searched tasks and on 1 of 3 held-out tasks. The search never showed its agent the held-out tasks.',
    );
    expect(
      ConfigPullRequestBody.of({ ...FACTS, maxRegressions: 2 }),
    ).not.toContain('regression limit');
  });

  it('names the limit the station’s replay noise allows when the line writes none', () => {
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        regressions: { searched: 2, heldOut: 1, total: 3 },
        maxRegressions: 2,
        exceedsRegressionLimit: true,
        limitSizedToNoise: true,
      }),
    ).toContain(
      "Against the live config it regressed on 3 tasks, over the limit of 2 the station's replay noise allows, so weigh that before merging.",
    );
  });

  it('says when the regressions could not be counted yet', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      regressions: { searched: null, heldOut: null, total: null },
      heldOutPending: true,
    });

    expect(body).toContain(
      'Spotlight could not compare it with the live config on the searched tasks. Its held-out replay had not finished. The search never showed its agent the held-out tasks.',
    );
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        regressions: { searched: 1, heldOut: null, total: 1 },
      }),
    ).toContain(
      'Against the live config it regressed on 1 of 7 searched tasks. It was not replayed on the held-out tasks.',
    );
  });

  it('says what changes, with a multi-line value as a diff', () => {
    const body = ConfigPullRequestBody.of(FACTS);

    expect(body).toContain(
      '## What changes\n\n- `effort`: `low` → `high`\n\n**`prompt`**: changed\n\n```diff\n@@ -1,1 +1,2 @@\n-Build it.\n+Build it, then drain the queue.\n+Keep the order.\n```',
    );
    expect(body).toContain(
      'This changes the station as the candidate has it: `prompt`, `effort`.',
    );
  });

  it('keeps every folded change out of the list, so the list and the folds both render', () => {
    const long = (part: string) => ({
      part,
      name: null,
      kind: 'changed' as const,
      was: `${part} was.\nOn two lines.`,
      now: `${part} now.\nOn two lines.`,
    });
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      changes: [
        long('prompt'),
        FACTS.changes[1],
        long('skills'),
        { ...long('model'), was: 'm1', now: 'm2' },
      ],
    });
    const section = body.slice(
      body.indexOf('## What changes'),
      body.indexOf('\n## ', body.indexOf('## What changes') + 1),
    );
    const blocks = section.split('\n\n');
    const lines = section.split('\n');

    expect(blocks[1]).toBe(
      '- `effort`: `low` → `high`\n- `model`: `m1` → `m2`',
    );
    expect(
      blocks.filter((each) =>
        each.split('\n').some((line) => line.startsWith('- ')),
      ),
    ).toEqual([blocks[1]]);
    expect(lines.filter((each) => /^\s+(<\/?details|```)/.test(each))).toEqual(
      [],
    );
    expect(
      lines.flatMap((each, at) =>
        each.startsWith('```diff') ? [lines[at - 1], lines[at - 2]] : [],
      ),
    ).toEqual(['', '**`prompt`**: changed', '', '**`skills`**: changed']);
  });

  it('shows a one-line edit deep in a long prompt as its removed and added lines (R11-P2-80)', () => {
    const was = Array.from(
      { length: 120 },
      (_, at) => `Line ${at + 1}: ${'keep the queue in order. '.repeat(3)}`,
    ).join('\n');
    const now = was.replace(
      /^Line 49: .*$/m,
      'Line 49: drain the queue before you build.',
    );
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      changes: [{ part: 'prompt', name: null, kind: 'changed', was, now }],
    });

    expect(body).toContain('```diff\n@@ -46,7 +46,7 @@\n Line 46: ');
    expect(body).toContain(
      `\n-Line 49: ${'keep the queue in order. '.repeat(3)}\n+Line 49: drain the queue before you build.\n Line 50: `,
    );
    expect(body).not.toContain('Line 45:');
    expect(body).not.toContain('Line 53:');
    expect(body).not.toContain('Was and now');
    expect(body).not.toContain('Spotlight cut');
  });

  it('keeps was and now for a long value on one line', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      changes: [
        {
          part: 'model',
          name: null,
          kind: 'changed',
          was: `a ${'b'.repeat(100)}`,
          now: `c ${'d'.repeat(100)}`,
        },
      ],
    });

    expect(body).toContain(
      `**\`model\`**: changed\n\n<details><summary>Was and now</summary>\n\nWas:\n\n\`\`\`text\na ${'b'.repeat(100)}\n\`\`\``,
    );
    expect(body).not.toContain('```diff');
  });

  it('cuts a huge diff and says so', () => {
    const was = Array.from({ length: 500 }, (_, at) => `old ${at}`).join('\n');
    const now = Array.from({ length: 500 }, (_, at) => `new ${at}`).join('\n');
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      changes: [{ part: 'prompt', name: null, kind: 'changed', was, now }],
    });

    expect(body).toContain('```diff\n@@ -1,59 +0,0 @@\n-old 0\n');
    expect(body).toContain('\n-old 58\n```');
    expect(body).not.toContain('new 0');
    expect(body).toContain(
      '\n```\n\nSpotlight cut this diff at 60 of 1001 lines.',
    );
  });

  it('cuts at a hunk end, keeps the block under its size and recounts a cut hunk', () => {
    const was = Array.from(
      { length: 400 },
      (_, at) => `${at} ${'x'.repeat(90)}`,
    ).join('\n');
    const now = was
      .split('\n')
      .map((line, at) => (at % 20 === 10 ? `${line}!` : line))
      .join('\n');
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      changes: [{ part: 'prompt', name: null, kind: 'changed', was, now }],
    });
    const block = body.slice(
      body.indexOf('```diff\n') + 8,
      body.indexOf('\n```', body.indexOf('```diff\n')),
    );
    const lines = block.split('\n');
    const headers = lines.flatMap((line, at) =>
      line.startsWith('@@') ? [at] : [],
    );

    expect(block.length).toBeLessThanOrEqual(4_000);
    expect(body).toMatch(/Spotlight cut this diff at \d+ of 180 lines\./);
    headers.forEach((at, index) => {
      const [, was, now] =
        /^@@ -\d+,(\d+) \+\d+,(\d+) @@$/.exec(lines[at]) ?? [];
      const hunk = lines.slice(at + 1, headers[index + 1] ?? lines.length);

      expect(hunk.filter((line) => !line.startsWith('+'))).toHaveLength(
        Number(was),
      );
      expect(hunk.filter((line) => !line.startsWith('-'))).toHaveLength(
        Number(now),
      );
    });
  });

  it('lists the held-out tasks, then the searched ones, each side with its reason in one line', () => {
    const body = ConfigPullRequestBody.of(FACTS);

    expect(body).toContain('## Task by task');
    expect(body.indexOf('### Held-out tasks')).toBeLessThan(
      body.indexOf('### Searched tasks'),
    );
    expect(body).toContain(
      '| Keep \\| the order | Succeeded: Checks passed. | Failed: Checks failed: npm test. | Yes |',
    );
    expect(body).toContain(
      '| Untitled task | Succeeded: Checks passed. | Succeeded: Judge passed it: The queue drains in order. | No |',
    );
  });

  it('reads a live side whose replay ended before it ran the task as not replayed (R10-29)', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      tasks: {
        heldOut: [
          row('Drain it', {
            live: {
              result: 'absent',
              successRate: null,
              reason: 'The replay ended before it ran this task.',
            },
          }),
        ],
        searched: [],
      },
    });

    expect(body).toContain(
      '| Drain it | Not replayed: The replay ended before it ran this task. | Succeeded: Judge passed it: The queue drains in order. | No |',
    );
  });

  it('caps each task table and says how many tasks it left out', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      tasks: {
        heldOut: Array.from({ length: 30 }, (_, at) => row(`Task ${at}`)),
        searched: [],
      },
    });

    expect(body).toContain('| Task 19 |');
    expect(body).not.toContain('| Task 20 |');
    expect(body).toContain('+10 more tasks.');
    expect(body).not.toContain('### Searched tasks');
  });

  it('says Spotlight started a search it asked for by itself, for a pattern', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      search: { ...FACTS.search, trigger: 'pattern' },
    });

    expect(body).toContain(
      '- Started by: Spotlight, for a pattern it found at the station, with nobody asking',
    );
  });

  it('says a person filed it from a pattern, what the reopened gate spent beyond the ceiling, and the noise its calibration measured (DOP-22)', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      search: {
        ...FACTS.search,
        trigger: 'pattern-request',
        spent: 10.73,
        spentBeyondCeiling: 2.09,
        ceiling: 10,
        spread: null,
        discordance: 0,
      },
    });

    expect(body).toContain(
      '- Started by: a person, for a pattern Spotlight found at the station',
    );
    expect(body).toContain(
      '- Spent: 10.73 USD: 8.64 USD of the 10.00 USD ceiling, and 2.09 USD on replays of new tasks after the search ended, which run on money of their own beyond the ceiling',
    );
    expect(body).toContain(
      '- Noise: Two replays of the live config on the same task disagreed on 0% of the tasks of its calibration (A/A discordance). The line counts',
    );
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        search: { ...FACTS.search, discordance: 0.11 },
      }),
    ).toContain(
      'between repeats of the same runs. Two replays of the live config on the same task disagreed on 11% of the tasks',
    );
  });

  it('says gate (b) assumed the A/A discordance it was sized at while Spotlight has not measured the noise (R10-30)', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      search: { ...FACTS.search, spread: null, discordance: null },
      proof: {
        candidateId: CandidateId.of('fix'),
        pattern: null,
        control: catastropheBoundOf(
          Array.from({ length: 12 }, () => ({ candidate: 1, baseline: 1 })),
          controlSizingOf(0.2, 0.25, TWO_A_SIDE, true),
        ),
      },
    });

    expect(body).toContain(
      '- Noise: Spotlight has not measured the noise of the replay set yet, so gate (b) assumed an A/A discordance of 20%. The line counts',
    );
    expect(body).toContain('at an assumed A/A discordance of 0.20');
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        search: { ...FACTS.search, spread: null, discordance: null },
      }),
    ).toContain(
      '- Noise: Spotlight has not measured the noise of the replay set yet. The line counts',
    );
    const assumedProof = {
      candidateId: CandidateId.of('fix'),
      pattern: null,
      control: catastropheBoundOf(
        Array.from({ length: 12 }, () => ({ candidate: 1, baseline: 1 })),
        controlSizingOf(0.2, 0.25, TWO_A_SIDE, true),
      ),
    };

    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        search: { ...FACTS.search, spread: null, discordance: 0.11 },
        proof: assumedProof,
      }),
    ).toContain(
      'disagreed on 11% of the tasks of its calibration (A/A discordance). Gate (b) was sized before that, at an assumed 20%. The line counts',
    );
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        search: { ...FACTS.search, discordance: null },
        proof: assumedProof,
      }),
    ).toContain(
      'between repeats of the same runs. Gate (b) assumed an A/A discordance of 20%. The line counts',
    );
  });

  it('says plainly, after what it found, that the station is calibrated with a caveat (DOP-49)', () => {
    const caveat = calibratedWithCaveat({
      kind: 'replay-borderline',
      borderlines: [
        { figure: 'success', count: 12, of: 18 },
        { figure: 'discordance', count: 4, of: 18 },
      ],
      minSuccess: 0.7,
      maxSentBackSuccess: 0.3,
      maxDiscordance: 0.2,
    });
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      search: { ...FACTS.search, caveat },
    });

    expect(caveat).toBe(
      'Calibrated with a caveat: the accepted side sits within sampling error of its bar (12 of 18 replays of first runs people accepted succeeded; Spotlight needs at least 70%), and A/A discordance sits within sampling error of its bar (two replays of the same task disagreed on 4 of 18 tasks; Spotlight allows at most 20%). Spotlight searches the station anyway; its replay scores may track live runs less closely than the standard asks.',
    );
    expect(body.split('\n\n')[1]).toBe(caveat);
    expect(ConfigPullRequestBody.of(FACTS)).not.toContain('caveat');
  });

  it('says how the search ran, and what else Spotlight found', () => {
    const body = ConfigPullRequestBody.of(FACTS);

    expect(body).toContain('- Started by: a station alert');
    expect(body).toContain(
      '- Iterations: 3 of 3, with up to 2 candidates in each',
    );
    expect(body).toContain(
      '- Reflections: 1 of the iterations looked into why tasks failed',
    );
    expect(body).toContain('- Spent: 1.50 USD of the 5.00 USD ceiling');
    expect(body).toContain('- Search agent: claude-code · opus');
    expect(body).toContain('- Tasks: 7 searched, 3 held out');
    expect(body).toContain('- Replay set: 12 runs, refreshed 2026-10-27');
    expect(body).toContain(
      '- Noise: Success on the replay set moves by up to 6 points between repeats of the same runs. The line counts a gain of at least 5 points as real (`min_gain`).',
    );
    expect(body).toContain(
      '## What else Spotlight found\n\n- “Drain on restart”: the cause is the judge. Update the judge’s claims.',
    );
    expect(ConfigPullRequestBody.of({ ...FACTS, found: [] })).not.toContain(
      '## What else Spotlight found',
    );
  });

  it('stays under the size limit of GitHub by leaving out whole sections from the end', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      found: Array.from({ length: 80 }, (_, at) => `${at} ${'y'.repeat(990)}`),
      tasks: {
        heldOut: Array.from({ length: 20 }, (_, at) =>
          row(`${at} ${'t'.repeat(300)}`, {
            candidate: {
              result: 'failed',
              successRate: 0,
              reason: 'r'.repeat(990),
            },
          }),
        ),
        searched: [],
      },
    });

    expect(body.length).toBeLessThan(65_536);
    expect(body).not.toContain('## What else Spotlight found');
    expect(body).toMatch(
      /Spotlight left out the last 1 section to keep this description under the limit of GitHub, 65536 characters\.$/,
    );
    expect((body.match(/```/g) ?? []).length % 2).toBe(0);
    expect((body.match(/<details>/g) ?? []).length).toBe(
      (body.match(/<\/details>/g) ?? []).length,
    );
  });

  it('escapes what a run, a judge or an agent wrote, so it cannot break the table or add markup', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      tasks: {
        heldOut: [
          row('Keep | order\nnext <!-- hidden --> </details>', {
            candidate: {
              result: 'failed',
              successRate: 0,
              reason:
                'Judge failed it: see [here](https://evil.test) and ![x](https://evil.test/x.png) @octocat.',
            },
          }),
        ],
        searched: [],
      },
      found: ['Fix it. <!-- ', '</details> and [a](https://evil.test)'],
    });
    const [line] = body.split('\n').filter((each) => each.startsWith('| Keep'));

    expect(line.split(' | ')).toHaveLength(4);
    expect(body).not.toContain('<!--');
    expect(body).not.toMatch(/(^|[^\\])<\/details> and/);
    expect(body).not.toMatch(/(^|[^\\])\]\(https:/);
    expect(body).not.toMatch(/(^|[^\\])!\[x/);
    expect(body).toContain('@\u200boctocat');
  });

  it('caps a long task title', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      tasks: { heldOut: [row('x'.repeat(500))], searched: [] },
    });
    const line = body.split('\n').find((each) => each.startsWith('| xxx'));

    expect(line?.split(' | ')[0].length).toBeLessThanOrEqual(125);
    expect(line).toContain('…');
  });

  it('says the change hides nothing the checks look for, and how tool errors compared', () => {
    const body = ConfigPullRequestBody.of(FACTS);

    expect(body).toContain('## Checks against hiding the failure');
    expect(body).toContain('swallows no error, reports nothing less');
    expect(body).toContain(
      'Its replays show 5 tool errors against 6 tool errors for the live config, on the same 4 tasks, and it succeeds more often.',
    );
    expect(body).not.toContain('before you merge it');
  });

  it('shows what the hiding checks and the observability guard flagged, and asks the reviewer to check the cause', () => {
    const body = ConfigPullRequestBody.of({
      ...FACTS,
      checks: {
        hiding: [
          {
            kind: 'raised-limit',
            verdict: 'needs-a-person',
            field: 'prompt',
            quote: 'Use a test timeout of 120 s.',
          },
          {
            kind: 'removed-pattern-tool',
            verdict: 'needs-a-person',
            field: 'tools',
            quote: 'github',
          },
        ],
        observability: {
          changes: [
            {
              measure: 'tool-errors',
              tasks: 3,
              seed: 9,
              candidate: 1.5,
              cut: true,
            },
            { measure: 'steps', tasks: 3, seed: 90, candidate: 80, cut: false },
          ],
          outcomeUnchanged: true,
          flagged: true,
        },
      },
    });

    expect(body).toContain('raises a limit, a timeout or the number of tries');
    expect(body).toContain('which the pattern it was asked to fix names');
    expect(body).toContain(
      '1.5 tool errors against 9 tool errors for the live config, and 80 journal steps against 90 journal steps for the live config, on the same 3 tasks, while it succeeds no more often',
    );
    expect(body).toContain('before you merge it');
    expect(body).not.toContain('swallows no error');
  });

  it('says when it could not compare tool errors with the live config', () => {
    expect(
      ConfigPullRequestBody.of({
        ...FACTS,
        checks: { hiding: [], observability: null },
      }),
    ).toContain('could not compare tool errors and journal steps');
  });
});
