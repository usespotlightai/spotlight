import {
  CONFIG_FIX_TAKES_EFFECT_WITHIN_MS,
  configFixOutcomeOf,
  configFixFeedsOf,
  configChangeOf,
  handFixAppliedAt,
  stationConfigFilesOf,
} from '@maintenance/domain/services/config-fix';
import type { RunConfig } from '@maintenance/domain/value-objects/run-config';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const SOURCE = {
  repository: 'usespotlightai/qa-tidepool',
  path: 'spotlight/line-core-delivery.tf',
};

const SKILL_FILE = 'skills/core/tidepool-conventions/SKILL.md';

describe('the files of the station config that a merged fix changed', () => {
  it('keeps the files in the folder of the line’s Terraform, in its repository, by their path in that folder', () => {
    expect(
      stationConfigFilesOf(SOURCE, [
        { repository: 'usespotlightai/qa-tidepool', path: 'src/app.ts' },
        {
          repository: 'UseSpotlightAI/qa-tidepool',
          path: `spotlight/${SKILL_FILE}`,
        },
        {
          repository: 'usespotlightai/qa-tidepool',
          path: 'spotlight/line-core-delivery.tf',
        },
        {
          repository: 'usespotlightai/qa-tidepool',
          path: `spotlight/${SKILL_FILE}`,
        },
      ]),
    ).toEqual(['line-core-delivery.tf', SKILL_FILE]);
  });

  it('keeps none of the code, another repository, or for a line without a Terraform source', () => {
    const code = [
      { repository: 'usespotlightai/qa-tidepool', path: 'AGENTS.md' },
      { repository: 'usespotlightai/qa-tidepool', path: 'spotlightx/a.md' },
      { repository: 'usespotlightai/other', path: 'spotlight/a.tf' },
    ];

    expect(stationConfigFilesOf(SOURCE, code)).toEqual([]);
    expect(
      stationConfigFilesOf(null, [
        { repository: 'usespotlightai/qa-tidepool', path: 'spotlight/a.tf' },
      ]),
    ).toEqual([]);
  });

  it('keeps only a Terraform file when the Terraform is at the root of its repository', () => {
    const atRoot = { repository: 'acme/config', path: 'delivery.tf' };

    expect(
      stationConfigFilesOf(atRoot, [
        { repository: 'acme/config', path: 'src/index.ts' },
      ]),
    ).toEqual([]);
    expect(
      stationConfigFilesOf(atRoot, [
        { repository: 'acme/config', path: 'teams/core.tf' },
      ]),
    ).toEqual(['teams/core.tf']);
  });
});

describe('the parts of the station config that the files of a fix feed', () => {
  const SKILLS = ['tidepool-conventions', 'grafana'];

  it('takes a file in a folder named as a skill of the station for that skill', () => {
    expect(
      configFixFeedsOf(
        [SKILL_FILE, 'skills/core/tidepool-conventions/refs/naming.md'],
        SKILLS,
      ),
    ).toEqual([[{ kind: 'skill', key: 'tidepool-conventions' }]]);
  });

  it('takes the deepest folder named as a skill, and not the file’s own name', () => {
    expect(
      configFixFeedsOf(['grafana/tidepool-conventions/a.md'], SKILLS),
    ).toEqual([[{ kind: 'skill', key: 'tidepool-conventions' }]]);
    expect(configFixFeedsOf(['prompts/grafana.md'], SKILLS)).toEqual([
      [{ kind: 'prompt' }],
    ]);
  });

  it('takes a Markdown or text file outside the skills folder for the prompt, and a Terraform file for the settings, the prompt and the skills it can hold', () => {
    expect(
      configFixFeedsOf(['prompts/core/delivery/implementation.md'], SKILLS),
    ).toEqual([[{ kind: 'prompt' }]]);
    expect(configFixFeedsOf(['line-core-delivery.tf'], SKILLS)).toEqual([
      [
        { kind: 'prompt' },
        { kind: 'settings' },
        { kind: 'skill', key: 'grafana' },
        { kind: 'skill', key: 'tidepool-conventions' },
      ],
    ]);
  });

  it('keeps the parts of each file apart', () => {
    expect(
      configFixFeedsOf([SKILL_FILE, 'prompts/implementation.md'], SKILLS),
    ).toEqual([
      [{ kind: 'prompt' }],
      [{ kind: 'skill', key: 'tidepool-conventions' }],
    ]);
  });

  it('cannot tell the part of Terraform variables, another file or a skill whose folder is not named as its key, so the whole config is compared', () => {
    for (const file of [
      'terraform.tfvars',
      '.terraform.lock.hcl',
      'scripts/setup.sh',
      'skills/core/renamed/SKILL.md',
    ]) {
      expect(configFixFeedsOf([SKILL_FILE, file], SKILLS)).toBeNull();
    }
  });

  it('names each feed once, each part once in it, in the same order whatever the order of the files', () => {
    const path = fc.constantFrom(
      SKILL_FILE,
      'skills/core/grafana/SKILL.md',
      'prompts/implementation.md',
      'line.tf',
      'skills/other/SKILL.md',
    );
    const keyOf = (part: { kind: string; key?: string }) =>
      part.kind === 'skill' ? `skill:${part.key}` : part.kind;

    fc.assert(
      fc.property(fc.array(path, { minLength: 1 }), (files) => {
        const feeds = configFixFeedsOf(files, SKILLS);

        expect(feeds === null).toBe(files.includes('skills/other/SKILL.md'));

        const named = (feeds ?? []).map((feed) => feed.map(keyOf).join(','));

        expect(new Set(named).size).toBe(named.length);

        for (const feed of feeds ?? []) {
          expect(feed.length).toBeGreaterThan(0);
          expect(new Set(feed.map(keyOf)).size).toBe(feed.length);
        }

        expect(configFixFeedsOf([...files].reverse(), SKILLS)).toEqual(feeds);
        expect(feeds?.length ?? 1).toBeGreaterThan(0);
      }),
    );
  });
});

describe('what the runs show of a config fix', () => {
  const MERGED = new Date('2026-12-01T00:00:00.000Z');
  const UP = new Date(MERGED.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS);
  const SOON = new Date(MERGED.getTime() + 60 * 60 * 1000);
  const LATE = new Date(UP.getTime() + 60 * 60 * 1000);

  const CONVENTIONS = { key: 'tidepool-conventions', hash: 'skill_old' };
  const GRAFANA = { key: 'grafana', hash: 'grafana_1' };
  const CONFIG: RunConfig = {
    prompt: 'Implement the task.',
    skills: [CONVENTIONS, GRAFANA],
    settings: '{"model":"opus"}',
  };
  const configured = (config: RunConfig | null, agentFingerprint: string) => ({
    agentFingerprint,
    config,
  });
  const ran = (config: RunConfig | null, beganAt: Date, agent = 'agent_x') => ({
    beganAt,
    ...configured(config, agent),
  });
  const withSkill = (hash: string): RunConfig => ({
    ...CONFIG,
    skills: [{ key: 'tidepool-conventions', hash }, GRAFANA],
  });
  const FIX = { mergedAt: MERGED, files: [SKILL_FILE] };
  const BEFORE = configured(CONFIG, 'agent_old');

  it('is changed as soon as one run since the merge uses another version of the part the fix changed', () => {
    expect(
      configFixOutcomeOf(FIX, {
        before: BEFORE,
        since: [ran(withSkill('skill_new'), SOON), ran(CONFIG, SOON)],
      }),
    ).toEqual({ kind: 'changed' });
  });

  it('does not take a change to another part for the fix', () => {
    const others: RunConfig[] = [
      { ...CONFIG, settings: '{"model":"sonnet"}' },
      { ...CONFIG, prompt: 'Implement the task well.' },
      {
        ...CONFIG,
        skills: [CONVENTIONS, { key: 'grafana', hash: 'grafana_2' }],
      },
    ];

    for (const other of others) {
      expect(
        configFixOutcomeOf(FIX, {
          before: BEFORE,
          since: [ran(other, LATE, 'agent_new')],
        }),
      ).toEqual({
        kind: 'unchanged',
        parts: [{ kind: 'skill', key: 'tidepool-conventions' }],
      });
    }
  });

  it('takes a skill the station stops or starts enabling for a change of its skill', () => {
    expect(
      configFixOutcomeOf(FIX, {
        before: BEFORE,
        since: [ran({ ...CONFIG, skills: [GRAFANA] }, SOON)],
      }),
    ).toEqual({ kind: 'changed' });
  });

  it('compares a Terraform fix by its settings, the skills the station enables, the text of each skill and the prompt', () => {
    const tf = { mergedAt: MERGED, files: ['line-core-delivery.tf'] };

    expect(
      configFixOutcomeOf(tf, {
        before: BEFORE,
        since: [ran({ ...CONFIG, settings: '{"model":"sonnet"}' }, SOON)],
      }),
    ).toEqual({ kind: 'changed' });
    expect(
      configFixOutcomeOf(tf, {
        before: BEFORE,
        since: [ran(withSkill('skill_new'), SOON)],
      }),
    ).toEqual({ kind: 'changed' });
    expect(
      configFixOutcomeOf(tf, {
        before: BEFORE,
        since: [ran(CONFIG, LATE, 'agent_new')],
      }),
    ).toEqual({
      kind: 'unchanged',
      parts: [
        { kind: 'prompt' },
        { kind: 'settings' },
        { kind: 'skill', key: 'grafana' },
        { kind: 'skill', key: 'tidepool-conventions' },
      ],
    });
  });

  it('takes a fix of several files only once the runs show each file’s part changed, and names the ones they do not', () => {
    const both = {
      mergedAt: MERGED,
      files: [SKILL_FILE, 'prompts/implementation.md'],
    };
    const newPrompt = { ...CONFIG, prompt: 'Implement the task well.' };

    expect(
      configFixOutcomeOf(both, {
        before: BEFORE,
        since: [ran(newPrompt, LATE)],
      }),
    ).toEqual({
      kind: 'unchanged',
      parts: [{ kind: 'skill', key: 'tidepool-conventions' }],
    });
    expect(
      configFixOutcomeOf(both, {
        before: BEFORE,
        since: [ran(newPrompt, SOON)],
      }),
    ).toEqual({ kind: 'waiting' });
    expect(
      configFixOutcomeOf(both, {
        before: BEFORE,
        since: [
          ran({ ...withSkill('skill_new'), prompt: newPrompt.prompt }, SOON),
        ],
      }),
    ).toEqual({ kind: 'changed' });
  });

  it('compares a fix merged before Spotlight kept its files by the whole agent fingerprint', () => {
    const legacy = { mergedAt: MERGED, files: null };

    expect(
      configFixOutcomeOf(legacy, {
        before: BEFORE,
        since: [ran(CONFIG, SOON, 'agent_new')],
      }),
    ).toEqual({ kind: 'changed' });
    expect(
      configFixOutcomeOf(legacy, {
        before: BEFORE,
        since: [ran(null, LATE, 'agent_old')],
      }),
    ).toEqual({ kind: 'unchanged', parts: null });
  });

  it('compares a fix with a file of no known part by the whole agent fingerprint', () => {
    const unsure = { mergedAt: MERGED, files: ['terraform.tfvars'] };

    expect(
      configFixOutcomeOf(unsure, {
        before: BEFORE,
        since: [
          ran({ ...CONFIG, settings: '{"model":"sonnet"}' }, SOON, 'agent_new'),
        ],
      }),
    ).toEqual({ kind: 'changed' });
    expect(
      configFixOutcomeOf(unsure, {
        before: BEFORE,
        since: [ran(CONFIG, LATE, 'agent_old')],
      }),
    ).toEqual({ kind: 'unchanged', parts: null });
  });

  it('is unknown without a config from before the merge', () => {
    for (const before of [null, configured(null, 'agent_old')]) {
      expect(
        configFixOutcomeOf(FIX, { before, since: [ran(CONFIG, LATE)] }),
      ).toEqual({ kind: 'unknown' });
    }
  });

  it('waits while no run that began once the time was up shows the config', () => {
    for (const since of [
      [],
      [ran(CONFIG, SOON)],
      [ran(CONFIG, new Date(UP.getTime() - 1))],
      [ran(null, LATE), ran(CONFIG, SOON)],
    ]) {
      expect(configFixOutcomeOf(FIX, { before: BEFORE, since })).toEqual({
        kind: 'waiting',
      });
    }
  });

  it('is unchanged once a run that began after the time was up still uses the old part', () => {
    expect(
      configFixOutcomeOf(FIX, {
        before: BEFORE,
        since: [ran(CONFIG, UP), ran(null, SOON), ran(CONFIG, SOON)],
      }),
    ).toEqual({
      kind: 'unchanged',
      parts: [{ kind: 'skill', key: 'tidepool-conventions' }],
    });
  });

  it('never reads a fix as changed when the part it changed is the same in every run', () => {
    const otherPart = fc.record({
      prompt: fc.option(fc.string(), { nil: null }),
      grafana: fc.string(),
      settings: fc.string(),
    });

    fc.assert(
      fc.property(
        fc.array(fc.tuple(otherPart, fc.integer({ min: 0, max: 10 })), {
          maxLength: 8,
        }),
        (runs) => {
          const since = runs.map(([other, days]) =>
            ran(
              {
                prompt: other.prompt,
                skills: [CONVENTIONS, { key: 'grafana', hash: other.grafana }],
                settings: other.settings,
              },
              new Date(MERGED.getTime() + days * 24 * 60 * 60 * 1000),
              `agent_${other.settings}`,
            ),
          );

          expect(
            configFixOutcomeOf(FIX, { before: BEFORE, since }).kind,
          ).not.toBe('changed');
        },
      ),
    );
  });
});

describe('whether the runs of a station show another config since a moment', () => {
  const run = (minutes: number, agentFingerprint: string | null) => ({
    beganAt: new Date(Date.UTC(2026, 11, 3, 5, minutes)),
    agentFingerprint,
  });
  const NEWEST_FIRST = [
    run(40, 'newer'),
    run(30, 'new'),
    run(20, null),
    run(10, 'old'),
  ];

  it('changed just before the earliest run on another config than the run before', () => {
    expect(configChangeOf(run(0, 'old'), NEWEST_FIRST, false)).toEqual({
      kind: 'changed',
      at: new Date(run(30, 'new').beganAt.getTime() - 1),
    });
    expect(configChangeOf(run(0, 'old'), NEWEST_FIRST, true)).toEqual({
      kind: 'changed',
      at: new Date(run(30, 'new').beganAt.getTime() - 1),
    });
  });

  it('is unchanged while the runs keep the config, also when not all were read', () => {
    expect(configChangeOf(run(0, 'old'), [run(10, 'old')], true)).toEqual({
      kind: 'unchanged',
    });
    expect(configChangeOf(run(0, 'old'), [], false)).toEqual({
      kind: 'unchanged',
    });
  });

  it('is unknown with no config before, or when the change may lie before the runs read', () => {
    expect(configChangeOf(run(0, null), [run(10, 'new')], false)).toEqual({
      kind: 'unknown',
    });
    expect(configChangeOf(null, [], false)).toEqual({ kind: 'unknown' });
    expect(
      configChangeOf(run(0, 'old'), [run(40, 'new'), run(30, 'new')], true),
    ).toEqual({ kind: 'unknown' });
    expect(
      configChangeOf(run(0, 'old'), [run(40, 'new'), run(30, 'new')], false),
    ).toEqual({
      kind: 'changed',
      at: new Date(run(30, 'new').beganAt.getTime() - 1),
    });
  });
});

describe('when a hand fix to the station config was applied', () => {
  const NOW = new Date('2026-12-03T06:20:48.804Z');
  const AT = new Date('2026-12-03T05:01:41.774Z');
  const changed = { kind: 'changed', at: AT } as const;
  const unchanged = { kind: 'unchanged' } as const;
  const unknown = { kind: 'unknown' } as const;

  it('is the change since the pattern was last seen', () => {
    expect(handFixAppliedAt(changed, unknown, NOW)).toEqual(AT);
  });

  it('is now when the station kept one config all the while it was seen', () => {
    expect(handFixAppliedAt(unchanged, unchanged, NOW)).toEqual(NOW);
  });

  it('is not known when the config changed while it was still seen, or the runs cannot tell', () => {
    expect(handFixAppliedAt(unchanged, changed, NOW)).toBeNull();
    expect(handFixAppliedAt(unchanged, unknown, NOW)).toBeNull();
    expect(handFixAppliedAt(unknown, unchanged, NOW)).toBeNull();
  });
});
