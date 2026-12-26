import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { BuiltInHarnesses } from '@runs/infrastructure/harnesses/built-in-harnesses';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { describe, expect, it } from 'vitest';

const known = new BuiltInHarnesses();

const claude = HarnessId.of('claude-code');
const cursor = HarnessId.of('cursor');
const opencode = HarnessId.of('opencode');

const entry = (id: string) => known.catalogue().find((each) => each.id === id);

describe('the harnesses Spotlight knows', () => {
  it('finds one by the name it is known under', () => {
    expect(entry('claude-code')?.name).toBe('Claude Code');
  });

  it('knows nothing of a harness it was never taught', () => {
    expect(entry('nothing-of-the-sort')).toBeUndefined();
    expect(known.commandFor(HarnessId.of('nothing'), null_())).toBeNull();
  });

  it('speaks ACP v2 to Claude Code and ACP v1 to the others', () => {
    const protocols = Object.fromEntries(
      known
        .catalogue()
        .map((harness) => [
          harness.id,
          known.commandFor(HarnessId.of(harness.id), null_())?.protocol,
        ]),
    );

    expect(protocols).toEqual({
      'claude-code': 'acp/2',
      cursor: 'acp/1',
      codex: 'acp/1',
      opencode: 'acp/1',
    });
  });

  it('has no two harnesses under one name', () => {
    const named = known.catalogue().map((harness) => harness.id);

    expect(new Set(named).size).toBe(named.length);
  });

  it('knows Cursor as well as Claude Code', () => {
    expect(entry('cursor')?.name).toBe('Cursor CLI');
  });

  it('says what to look for on a machine', () => {
    for (const each of known.catalogue()) {
      expect(each.executable.trim()).not.toBe('');
    }
  });

  it('gives each harness a way to discover its models', () => {
    for (const each of known.catalogue()) {
      expect(each.discovery.length).toBeGreaterThan(0);
    }
  });

  it('names the secrets that can hold each harness’s own model key', () => {
    expect(
      Object.fromEntries(
        known.catalogue().map((each) => [each.id, each.harnessKeys]),
      ),
    ).toEqual({
      'claude-code': ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
      cursor: ['CURSOR_API_KEY'],
      codex: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
      opencode: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY'],
    });
  });

  it('offers an effort ladder for each harness', () => {
    for (const each of known.catalogue()) {
      expect(each.efforts.length).toBeGreaterThan(0);
    }
  });

  it('tells Claude Code its model and effort through the environment', () => {
    const started = known.commandFor(claude, {
      model: HarnessModel.of('claude-opus-4-8'),
      effort: Effort.of('high'),
    });

    expect(started?.env?.ANTHROPIC_MODEL).toBe('claude-opus-4-8');
    expect(started?.env?.CLAUDE_CODE_EFFORT_LEVEL).toBe('high');
    expect(started?.executable).toBe('claude-agent-acp');
  });

  it('gives only Claude Code a price probe, because only it can say that a cost is a guess', () => {
    const probed = known
      .catalogue()
      .filter(
        ({ id }) =>
          known.commandFor(HarnessId.of(id), null_())?.priceProbe !== undefined,
      )
      .map(({ id }) => id);

    expect(probed).toEqual(['claude-code']);
  });

  // A stand-in for the CLI: it sends one request to the server the probe names, and reports the cost basis of the model.
  const claudeCli = (basis: string) => `#!${process.execPath}
const args = process.argv.slice(2);
const model = args[args.indexOf('--model') + 1];
fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages?beta=true', { method: 'POST', body: JSON.stringify({ model, stream: true }) })
  .then((answer) => answer.text())
  .then((text) => {
    if (!text.includes('message_stop') || process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.CLAUDE_CONFIG_DIR) process.exit(1);
    console.log(JSON.stringify({ type: 'result', total_cost_usd: 1, modelUsage: { [model]: ${basis} } }));
  });
`;

  it.each([
    ["{ costBasis: 'list' }", 'known'],
    ["{ costBasis: 'managed' }", 'known'],
    ["{ costBasis: 'unknown' }", 'unknown'],
    ['{}', 'unknown'],
    ['oops', 'unknown'],
  ])(
    'asks the CLI for the cost basis of a model: %s is %s',
    async (basis, answer) => {
      const folder = mkdtempSync(path.join(tmpdir(), 'claude-cli-'));

      try {
        const cli = path.join(folder, 'claude');
        writeFileSync(cli, claudeCli(basis));
        chmodSync(cli, 0o755);

        const [, ...args] = known.commandFor(claude, null_())?.priceProbe ?? [];
        const { stdout } = await promisify(execFile)(
          process.execPath,
          [...args, 'claude-opus-9'],
          {
            env: {
              CLAUDE_CODE_EXECUTABLE: cli,
              CLAUDE_CODE_OAUTH_TOKEN: 'the-run-s-own',
              CLAUDE_CONFIG_DIR: folder,
            },
          },
        );

        expect(stdout).toBe(answer);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );

  it('folds Cursor’s effort into the model it is given', () => {
    const started = known.commandFor(cursor, {
      model: HarnessModel.of('gpt-5'),
      effort: Effort.of('high'),
    });

    expect(started?.executable).toBe('cursor-agent');
    expect(started?.args).toEqual(['acp', '--model', 'gpt-5[effort=high]']);
  });

  it('leaves Cursor’s effort off when no model is chosen', () => {
    const started = known.commandFor(cursor, {
      model: null,
      effort: Effort.of('high'),
    });

    expect(started?.args).toEqual(['acp']);
  });

  it('imposes nothing when neither model nor effort is chosen', () => {
    const started = known.commandFor(claude, null_());

    expect(started?.env?.ANTHROPIC_MODEL).toBeUndefined();
    expect(started?.env?.CLAUDE_CODE_EFFORT_LEVEL).toBeUndefined();
  });

  it('tells OpenCode its model in its config and its effort as a session option it may refuse', () => {
    const started = known.commandFor(opencode, {
      model: HarnessModel.of('anthropic/claude-sonnet-4-5'),
      effort: Effort.of('high'),
    });

    expect(started?.executable).toBe('opencode');
    expect(started?.args).toEqual(['acp']);
    expect(JSON.parse(started?.env?.OPENCODE_CONFIG_CONTENT ?? '{}')).toEqual({
      share: 'disabled',
      autoupdate: false,
      model: 'anthropic/claude-sonnet-4-5',
    });
    expect(started?.sessionOptions).toEqual([
      { id: 'effort', value: 'high', optional: true },
    ]);
  });

  it('keeps OpenCode’s sessions in the run’s state and never shares them', () => {
    const started = known.commandFor(opencode, null_());

    expect(started?.env?.OPENCODE_DB).toBe(
      // oxlint-disable-next-line no-template-curly-in-string -- expanded by the runner
      '${SPOTLIGHT_STATE_DIR}/opencode.db',
    );
    expect(JSON.parse(started?.env?.OPENCODE_CONFIG_CONTENT ?? '{}')).toEqual({
      share: 'disabled',
      autoupdate: false,
    });
    expect(started?.sessionOptions).toBeUndefined();
  });

  it('describes what each harness offers', () => {
    expect(entry('claude-code')?.efforts).toContain('high');
    expect(entry('cursor')?.discovery).toEqual(['cursor-agent', 'models']);
  });
});

const null_ = () => ({ model: null, effort: null });

describe('where a harness finds skills', () => {
  const harnesses = new BuiltInHarnesses();

  it('lays them where Claude Code reads project skills itself', () => {
    expect(harnesses.skillsFor(HarnessId.of('claude-code'))).toEqual({
      directory: '.claude/skills',
      readByHarness: true,
    });
  });

  it('lays them beside Spotlight’s own for a harness not known to read them', () => {
    expect(harnesses.skillsFor(HarnessId.of('cursor'))).toEqual({
      directory: '.spotlight/skills',
      readByHarness: false,
    });
  });

  it('says nothing for a harness it does not know', () => {
    expect(harnesses.skillsFor(HarnessId.of('teleport'))).toBeNull();
  });

  it('names every setting file a harness profile may lay', () => {
    expect(harnesses.settingFiles()).toEqual([
      'claude/settings.json',
      'cursor/cli-config.json',
      'cursor/mcp.json',
      'codex/config.toml',
      'codex/rules/spotlight.rules',
    ]);
  });

  it('names each home any harness is laid skills in, once', () => {
    expect(harnesses.skillHomes()).toEqual([
      '.claude/skills',
      '.spotlight/skills',
      '.opencode/skills',
    ]);
  });
});
