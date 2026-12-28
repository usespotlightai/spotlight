import { STATION_SOURCE_FIELDS } from '@configuration/application/ports/station-source-edits.port';
import { HclStationSourceEdits } from '@configuration/infrastructure/terraform/hcl-station-source-edits';
import type { LineDefinitionStation } from '@lines/application/contracts/line-definition.contract';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { describe, expect, it } from 'vitest';

const LINE = `resource "spotlight_line" "core_delivery" {
  key  = "delivery"
  name = "Delivery"

  station {
    key     = "build"
    name    = "Build"
    kind    = "work"
    harness = "claude-code"
    prompt  = file("\${path.module}/prompts/build.md")
    tools   = []
    skills  = []
  }

  station {
    key    = "ship"
    name   = "Ship"
    kind   = "work"
    prompt = file("\${path.module}/prompts/build.md")
  }
}
`;

const SEED: LineDefinitionStation = {
  key: 'build',
  name: 'Build',
  kind: 'work',
  harness: 'claude-code',
  prompt: 'Build it.\n',
  diffs: true,
  decisions: true,
  memories: true,
  alerts: [],
  tools: [],
  skills: [],
  passesTo: [],
  ends: false,
};

const edited = (
  candidate: Partial<LineDefinitionStation>,
  file = LINE,
  seed: LineDefinitionStation = SEED,
) =>
  new HclStationSourceEdits().edited({
    file: { path: 'main.tf', content: file },
    teamId: 'team-core',
    teamKey: 'core',
    lineKey: LineKey.of('delivery'),
    stationKey: StationKey.of('build'),
    seed,
    candidate: { ...SEED, ...candidate },
    fields: STATION_SOURCE_FIELDS,
    configFiles: [{ path: 'prompts/build.md', content: 'Build it.\n' }],
    madeFiles: [],
    repositoryPaths: [
      { path: 'main.tf', isLink: false },
      { path: 'prompts/build.md', isLink: false },
    ],
  });

describe('HclStationSourceEdits', () => {
  it('reads a switch a work station leaves out as on', async () => {
    const answer = await edited({ model: 'opus' }, LINE, {
      ...SEED,
      memories: false,
    });

    expect(!answer.ok && answer.failure.code).toBe('base-changed');
  });

  it('changes only the fields the candidate changed', async () => {
    const answer = await edited({
      prompt: 'Build it, in order.\n',
      decisions: false,
      model: 'opus',
    });

    expect(answer.ok && answer.files.map((each) => each.path)).toEqual([
      'main.tf',
      'prompts/core/delivery/build.md',
    ]);
    expect(answer.ok && answer.files[0]?.content).toBe(
      LINE.replace(
        // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
        '    prompt  = file("${path.module}/prompts/build.md")',
        // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
        '    prompt  = file("${path.module}/prompts/core/delivery/build.md")',
      ).replace(
        '    skills  = []\n',
        '    skills  = []\n\n    model     = "opus"\n    decisions = false\n',
      ),
    );
  });

  it('writes a change beside a prompt that Terraform computes, whichever way its accents are stored, and not beside one with another accent', async () => {
    const computed = LINE.replace(
      // oxlint-disable-next-line no-template-curly-in-string -- a Terraform expression
      '    prompt  = file("${path.module}/prompts/build.md")\n    tools',
      '    prompt  = local.build_prompt\n    tools',
    );
    const beside = (prompt: string) =>
      edited({ prompt, model: 'opus' }, computed, {
        ...SEED,
        prompt: 'Pr\u00fcfe es.\n',
      });

    for (const prompt of ['Pr\u00fcfe es.\n', 'Pru\u0308fe es.\n']) {
      const answer = await beside(prompt);

      expect(answer.ok && answer.unchecked).toEqual(['prompt']);
      expect(answer.ok && answer.files.map((each) => each.path)).toEqual([
        'main.tf',
      ]);
    }

    const other = await beside('Pru\u0302fe es.\n');

    expect(!other.ok && other.failure.code).toBe('computed-attribute');
  });

  it('writes only the fields the request may change', async () => {
    const answer = await new HclStationSourceEdits().edited({
      file: { path: 'main.tf', content: LINE },
      teamId: 'team-core',
      teamKey: 'core',
      lineKey: LineKey.of('delivery'),
      stationKey: StationKey.of('build'),
      seed: SEED,
      candidate: { ...SEED, model: 'opus' },
      fields: ['prompt'],
      configFiles: [{ path: 'prompts/build.md', content: 'Build it.\n' }],
      madeFiles: [],
      repositoryPaths: [
        { path: 'main.tf', isLink: false },
        { path: 'prompts/build.md', isLink: false },
      ],
    });

    expect(answer).toEqual({
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: ['owner-unknown'],
      leftFiles: [],
      movedComments: [],
    });
  });

  it('names the error', async () => {
    const answer = await edited({ model: 'opus' }, 'resource "x" {\n');

    expect(!answer.ok && answer.failure.code).toBe('unparsable');
    expect(
      (await edited({ model: 'opus' }, LINE.replace('"build"', '"ship"'))).ok,
    ).toBe(false);
  });

  it('rejects a block value it cannot write as a failed edit', async () => {
    const unwritable: Partial<LineDefinitionStation> = {};
    Reflect.set(unwritable, 'description', { nested: true });

    const answer = await edited(unwritable);

    expect(!answer.ok && answer.failure.code).toBe('edit-failed');
  });

  it('writes a station whose judge’s claims are as the edit began, notes ones that changed since, and rejects them when the candidate changes them too', async () => {
    const judge = {
      claims: ['It adds a test.'],
      passThreshold: 0.5,
    };
    const judged = (claims: string) =>
      LINE.replace(
        '    skills  = []\n',
        `    skills  = []\n\n    judge {\n      claims         = [${claims}]\n      pass_threshold = 0.5\n    }\n`,
      );
    const seed = { ...SEED, judge };

    expect(
      (
        await edited(
          { judge, model: 'opus' },
          judged('"It adds a test."'),
          seed,
        )
      ).ok,
    ).toBe(true);

    const drifted = await edited(
      { judge, model: 'opus' },
      judged('"It adds two tests."'),
      seed,
    );

    expect(drifted.ok && drifted.drifted).toEqual([
      {
        field: 'judge.claims',
        values: {
          applied: ['It adds a test.'],
          inFile: ['It adds two tests.'],
        },
      },
    ]);

    const baseChanged = await edited(
      { judge: { ...judge, claims: ['It adds a test first.'] } },
      judged('"It adds two tests."'),
      seed,
    );

    expect(!baseChanged.ok && baseChanged.failure.code).toBe('base-changed');
  });

  it('reads a pass threshold left out of the file as 1, and calls one set there since the edit began drift', async () => {
    const judge = {
      claims: ['It adds a test.'],
    };
    const judged = (passThreshold: string) =>
      LINE.replace(
        '    skills  = []\n',
        `    skills  = []\n\n    judge {\n      claims        = ["It adds a test."]${passThreshold}\n    }\n`,
      );
    const seed = { ...SEED, judge };

    expect((await edited({ judge, model: 'opus' }, judged(''), seed)).ok).toBe(
      true,
    );

    const drifted = await edited(
      { judge, model: 'opus' },
      judged('\n      pass_threshold = 0.5'),
      seed,
    );

    expect(drifted.ok && drifted.drifted).toEqual([
      { field: 'judge.pass_threshold', values: { applied: 1, inFile: 0.5 } },
    ]);
  });
  it('rewrites only the judge claims when the candidate changes them', async () => {
    const judge = {
      claims: ['It adds a test.'],
      passThreshold: 0.5,
    };
    const file = LINE.replace(
      '    skills  = []\n',
      '    skills  = []\n\n    judge {\n      claims         = ["It adds a test."]\n      pass_threshold = 0.5\n    }\n',
    );
    const seed = { ...SEED, judge };

    const result = await edited(
      { judge: { ...judge, claims: ['It adds a test.', 'It keeps the API.'] } },
      file,
      seed,
    );

    expect(result.ok).toBe(true);
    const content = result.ok ? (result.files[0]?.content ?? '') : '';
    expect(content).toContain('"It keeps the API."');
    expect(content).toContain('pass_threshold = 0.5');
    expect(content.replace(/claims\s*=\s*\[[^\]]*\]/, 'claims = X')).toBe(
      file.replace(/claims\s*=\s*\[[^\]]*\]/, 'claims = X'),
    );
  });

  it('fails when the judge claims are not a plain value in the file', async () => {
    const judge = {
      claims: ['It adds a test.'],
    };
    const file = LINE.replace(
      '    skills  = []\n',
      '    skills  = []\n\n    judge {\n      claims        = local.claims\n    }\n',
    );

    const result = await edited(
      { judge: { ...judge, claims: ['It keeps the API.'] } },
      file,
      { ...SEED, judge },
    );

    expect(!result.ok && result.failure.code).toBe('edit-failed');
  });

  it('writes must-hold claims into a judge that left them out, and rewrites ones it set (DOP-66)', async () => {
    const judge = { claims: ['It adds a test.'], passThreshold: 0.5 };
    const file = LINE.replace(
      '    skills  = []\n',
      '    skills  = []\n\n    judge {\n      claims         = ["It adds a test."]\n      pass_threshold = 0.5\n    }\n',
    );
    const holding = {
      ...judge,
      claims: ['It adds a test.', 'It adds a CHANGELOG entry.'],
      mustHold: ['It adds a CHANGELOG entry.'],
    };

    const added = await edited({ judge: holding }, file, {
      ...SEED,
      judge,
    });

    expect(added.ok).toBe(true);
    const content = added.ok ? (added.files[0]?.content ?? '') : '';
    expect(content).toContain(
      '      pass_threshold = 0.5\n\n      must_hold = ["It adds a CHANGELOG entry."]\n    }',
    );

    const rewritten = await edited(
      { judge: { ...holding, mustHold: ['It adds a test.'] } },
      content,
      { ...SEED, judge: holding },
    );

    expect(rewritten.ok).toBe(true);
    expect(rewritten.ok ? rewritten.files[0]?.content : '').toContain(
      'must_hold = ["It adds a test."]',
    );
  });

  it('keeps claims written one per line that way, and writes several must-hold claims one per line (DOP-67)', async () => {
    const judge = {
      claims: ['It adds a test.', 'It keeps the API.'],
      passThreshold: 0.5,
    };
    const file = LINE.replace(
      '    skills  = []\n',
      '    skills  = []\n\n    judge {\n      claims = [\n        "It adds a test.",\n        "It keeps the API.",\n      ]\n      pass_threshold = 0.5\n    }\n',
    );
    const added = ['It updates the docs.', 'It adds a CHANGELOG entry.'];

    const result = await edited(
      {
        judge: {
          ...judge,
          claims: [...judge.claims, ...added],
          mustHold: added,
        },
      },
      file,
      { ...SEED, judge },
    );

    expect(result.ok ? result.files[0]?.content : '').toContain(
      '      claims = [\n        "It adds a test.",\n        "It keeps the API.",\n        "It updates the docs.",\n        "It adds a CHANGELOG entry.",\n      ]\n      pass_threshold = 0.5\n\n      must_hold = [\n        "It updates the docs.",\n        "It adds a CHANGELOG entry.",\n      ]\n    }',
    );
  });

  it('leaves a judge without must-hold claims as it was (DOP-66)', async () => {
    const judge = { claims: ['It adds a test.'] };
    const file = LINE.replace(
      '    skills  = []\n',
      '    skills  = []\n\n    judge {\n      claims = ["It adds a test."]\n    }\n',
    );

    const result = await edited(
      { judge: { claims: ['It adds two tests.'] } },
      file,
      { ...SEED, judge },
    );

    expect(result.ok ? result.files[0]?.content : '').not.toContain(
      'must_hold',
    );
  });

  it('says so when it cannot add must-hold claims to a judge written on one line (DOP-66)', async () => {
    const judge = { claims: ['It adds a test.'] };
    const file = LINE.replace(
      '    skills  = []\n',
      '    skills  = []\n\n    judge { claims = ["It adds a test."] }\n',
    );

    const result = await edited(
      { judge: { ...judge, mustHold: ['It adds a test.'] } },
      file,
      { ...SEED, judge },
    );

    expect(!result.ok && result.failure).toMatchObject({
      code: 'edit-failed',
      attribute: 'judge.must_hold',
    });
    expect(!result.ok && result.failure.message).toContain(
      'The `judge` block is written on one line',
    );
  });
});

const CEILINGS = `resource "spotlight_line" "core_delivery" {
  key  = "delivery"
  name = "Delivery"

  search {
    ceiling = 10
  }

  replay_check {
    ceiling = 10
  }

  station {
    key  = "build"
    name = "Build"
    kind = "work"

    search {
      ceiling = 12
    }
  }
}
`;

const raised = (
  block: 'search' | 'replay_check',
  station: string | null,
  from: number,
) =>
  new HclStationSourceEdits().raised({
    file: { path: 'main.tf', content: CEILINGS },
    teamId: 'team-core',
    teamKey: 'core',
    lineKey: LineKey.of('delivery'),
    stationKey: station === null ? null : StationKey.of(station),
    block,
    attribute: 'ceiling',
    from,
    to: 21,
    configFiles: [],
    repositoryPaths: null,
  });

const monthRaised = (content: string, from: number | null) =>
  new HclStationSourceEdits().raised({
    file: { path: 'main.tf', content },
    teamId: 'team-core',
    teamKey: 'core',
    lineKey: LineKey.of('delivery'),
    stationKey: null,
    block: 'search',
    attribute: 'monthlyCeiling',
    from,
    to: 56,
    configFiles: [],
    repositoryPaths: null,
  });

describe('HclStationSourceEdits raising a written ceiling (R11 F1)', () => {
  it('raises the line’s replay_check ceiling and nothing else', async () => {
    const answer = await raised('replay_check', null, 10);

    expect(answer.ok && answer.files[0]?.content).toBe(
      CEILINGS.replace(
        'replay_check {\n    ceiling = 10',
        'replay_check {\n    ceiling = 21',
      ),
    );
  });

  it('raises the station’s own search ceiling inside its station block', async () => {
    const answer = await raised('search', 'build', 12);

    expect(answer.ok && answer.files[0]?.content).toBe(
      CEILINGS.replace('ceiling = 12', 'ceiling = 21'),
    );
  });

  it('refuses when the file no longer writes the ceiling it raises from', async () => {
    const answer = await raised('search', null, 15);

    expect(!answer.ok && answer.failure.code).toBe('base-changed');
  });

  it('raises the line’s written monthly_ceiling, and writes a sized one into its search block (R11-P2-86)', async () => {
    const written = CEILINGS.replace(
      'search {\n    ceiling = 10',
      'search {\n    ceiling         = 10\n    monthly_ceiling = 40',
    );
    const raisedMonth = await monthRaised(written, 40);

    expect(raisedMonth.ok && raisedMonth.files[0]?.content).toBe(
      written.replace('monthly_ceiling = 40', 'monthly_ceiling = 56'),
    );

    const wroteMonth = await monthRaised(CEILINGS, null);

    expect(wroteMonth.ok && wroteMonth.files[0]?.content).toContain(
      'monthly_ceiling = 56',
    );
    expect(wroteMonth.ok && wroteMonth.files[0]?.content).toContain(
      'replay_check {\n    ceiling = 10',
    );
    expect((await monthRaised(written, null)).ok).toBe(false);
  });
});
