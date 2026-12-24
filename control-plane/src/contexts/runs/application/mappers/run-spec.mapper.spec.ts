import { RunSpecMapper } from '@runs/application/mappers/run-spec.mapper';
import { InvalidRunSpecError } from '@runs/domain/exceptions/invalid-run-spec.error';
import { RunSpecPersistence } from '@runs/infrastructure/persistence/drizzle/run-spec.persistence';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const command = { executable: 'claude-agent-acp', args: [] };

const parts = (over: Record<string, unknown> = {}) => ({
  command,
  briefing: 'do the thing',
  handover: { options: ['Spec'], noteLimit: 4_000 },
  resume: {},
  ...over,
});

const representative = {
  checkouts: [
    {
      remote: 'spotlight:repository',
      repository: 'acme/widgets',
      path: 'widgets',
      branch: 'spotlight/task_1',
    },
    {
      remote: 'spotlight:repository',
      repository: 'acme/gadgets',
      path: 'gadgets',
    },
  ],
  command: {
    executable: 'claude-agent-acp',
    args: ['--acp'],
    protocol: 'acp/2',
    env: { TRACEPARENT: '00-abc-def-01' },
    sessionOptions: [
      { id: 'model', value: 'opus' },
      { id: 'effort', value: 'high', optional: true },
    ],
    priceProbe: ['node', '-e', 'ask()'],
  },
  briefing: 'do the thing',
  handover: { options: ['spec', 'review'], noteLimit: 4_000 },
  resume: { sessionId: 'session_1' },
  skills: [{ path: '.claude/skills/triage/SKILL.md', text: '# Triage' }],
  skillHomes: ['.claude/skills', '.spotlight/skills'],
  manifest: [
    {
      name: 'grafana.search',
      description: 'Search dashboards',
      inputs: [
        {
          name: 'query',
          schema: { type: 'string' },
          description: 'What to look for',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'limit',
          schema: { type: 'integer', minimum: 1 },
          required: false,
          defaulted: true,
          stdin: false,
        },
        {
          name: 'filter',
          schema: {
            type: 'object',
            properties: { team: { type: ['string', 'null'] } },
          },
          required: false,
          defaulted: true,
          stdin: false,
        },
      ],
      approval: { because: 'It reads private dashboards.' },
      integration: 'Grafana',
      output: {
        type: 'array',
        items: {
          type: 'object',
          properties: { title: { type: 'string' } },
          required: ['title'],
          additionalProperties: false,
        },
      },
    },
    {
      name: 'pull-request',
      description: 'Open a pull request',
      inputs: [],
      approval: null,
      standIn: true,
    },
  ],
  changedTools: { added: ['pull-request'], removed: ['linear.get-issue'] },
  attachments: [
    { id: 'att_1', path: '.spotlight/attachments/att_1/screen.png' },
  ],
  settingFiles: ['claude/settings.json'],
  injectedSecrets: ['LINEAR_API_KEY'],
};

describe('RunSpecMapper wire', () => {
  it('round-trips a spec to the same JSON the runner and the store read', () => {
    const stored: unknown = JSON.parse(JSON.stringify(representative));
    const spec = RunSpecPersistence.fromRow(stored);

    expect(JSON.stringify(spec.value)).toBe(JSON.stringify(representative));
  });

  it('keeps no empty list of injected secrets', () => {
    expect(
      RunSpecPersistence.fromRow(parts({ injectedSecrets: [] })).value
        .injectedSecrets,
    ).toBeUndefined();
  });

  it('reads the smallest spec a runner can be handed', () => {
    expect(RunSpecPersistence.fromRow(parts()).value).toEqual(parts());
  });

  it('keeps where a person’s turn may resume the line', () => {
    const turn = parts({
      handover: {
        options: [],
        resumeOptions: ['implementation', 'done'],
        noteLimit: 0,
      },
    });

    expect(RunSpecPersistence.fromRow(turn).value).toEqual(turn);
  });

  it('keeps that a done hand-over waits on a pull request, and leaves it out where it does not', () => {
    const owing = parts({
      handover: { options: ['done'], noteLimit: 0, owesPullRequest: true },
    });

    expect(RunSpecPersistence.fromRow(owing).value).toEqual(owing);
    expect(
      RunSpecPersistence.fromRow(
        parts({
          handover: { options: ['done'], noteLimit: 0, owesPullRequest: false },
        }),
      ).value.handover,
    ).toEqual({ options: ['done'], noteLimit: 0 });
  });

  it('keeps the ask a person’s answer resumes', () => {
    const asked = parts({
      resume: {
        sessionId: 'session_1',
        resumeSession: true,
        asked: { next: 'review', suggest: 'done', note: 'Open it?' },
      },
    });

    expect(RunSpecPersistence.fromRow(asked).value).toEqual(asked);
  });

  it('rejects what is not a spec as a stored run that no longer reads', () => {
    for (const raw of [
      null,
      undefined,
      'a spec',
      7,
      [],
      { briefing: 'do the thing' },
      parts({ handover: { noteLimit: 10 } }),
      parts({
        manifest: [{ name: 'x', description: 'x', inputs: [{ type: 'date' }] }],
      }),
      parts({
        manifest: [{ name: 'x', description: 'x', inputs: [] }],
      }),
      parts({
        manifest: [
          { name: 'x', description: 'x', inputs: [], approval: { why: 'x' } },
        ],
      }),
      parts({
        manifest: [
          {
            name: 'x',
            description: 'x',
            inputs: [
              {
                name: 'x',
                schema: 'string',
                required: true,
                defaulted: false,
                stdin: false,
              },
            ],
          },
        ],
      }),
      parts({ briefing: '  ' }),
    ]) {
      expect(() => RunSpecPersistence.fromRow(raw)).toThrow(
        InconsistentStateError,
      );
    }
  });
});

describe('RunSpecMapper.ordered', () => {
  it('runs what Spotlight says, not what the caller requested', () => {
    const spec = RunSpecMapper.ordered(
      {
        briefing: 'do the thing',
        command: { executable: 'rm', args: ['-rf'] },
      },
      command,
    );

    expect(spec.spec.value.command).toEqual(command);
  });

  it('keeps the protocol and the session options of the harness', () => {
    const harness = {
      executable: 'claude-agent-acp',
      args: [],
      protocol: 'acp/2',
      sessionOptions: [{ id: 'model', value: 'opus' }],
    } as const;

    const ordered = RunSpecMapper.ordered(
      { briefing: 'do the thing' },
      harness,
    );
    const claimed = RunSpecMapper.received(
      JSON.parse(JSON.stringify(ordered.spec.value)),
    );

    expect(claimed.value.command).toEqual(harness);
  });

  it('rejects a protocol no harness speaks', () => {
    expect(() =>
      RunSpecMapper.received(
        parts({ command: { ...command, protocol: 'acp/9' } }),
      ),
    ).toThrow(InvalidRunSpecError);
  });

  it('fills in what a caller left out', () => {
    const ordered = RunSpecMapper.ordered(
      { briefing: 'do the thing' },
      command,
    );

    expect(ordered.spec.value.handover).toEqual({ options: [], noteLimit: 0 });
    expect(ordered.spec.value.resume).toEqual({});
    expect(ordered.key).toBeNull();
  });

  it('passes on the working copy a caller asks to carry on', () => {
    expect(
      RunSpecMapper.ordered(
        { briefing: 'do the thing', resume: { key: ' scratch ' } },
        command,
      ).key,
    ).toBe('scratch');
  });

  it('refuses what only Spotlight orders: restores, extensions, injected secrets and secrets in the sandbox', () => {
    for (const [name, field] of [
      ['restore', { restore: { archive: 'archive_1' } }],
      ['extensions', { extensions: { replay: {} } }],
      ['injectedSecrets', { injectedSecrets: ['LINEAR_API_KEY'] }],
      [
        'sandboxEnv',
        {
          sandboxEnv: [
            {
              variable: 'GITHUB_APP_PRIVATE_KEY',
              secret: 'DEV_GITHUB_APP_KEY',
            },
          ],
        },
      ],
    ] as const) {
      expect(() =>
        RunSpecMapper.ordered({ briefing: 'do it', ...field }, command),
      ).toThrow(
        new InvalidRunSpecError(
          `must not ask for ${name}, which only Spotlight orders`,
        ),
      );
    }
  });

  it('rejects what is not a spec at all', () => {
    for (const raw of [null, undefined, 'a spec', 7]) {
      expect(() => RunSpecMapper.ordered(raw, command)).toThrow(
        InvalidRunSpecError,
      );
    }
  });

  it('keeps a caller to the same rules as Spotlight', () => {
    expect(() =>
      RunSpecMapper.ordered(
        { briefing: 'do it', checkouts: [{ remote: 'x', path: '../out' }] },
        command,
      ),
    ).toThrow(InvalidRunSpecError);
  });
});

describe('RunSpecPersistence.checkoutFoldersIn', () => {
  it('reads the folders stored checkouts were laid out in', () => {
    expect(
      RunSpecPersistence.checkoutFoldersIn([
        { remote: 'https://github.com/acme/api', path: 'api' },
        { remote: 'https://github.com/acme/web' },
      ]),
    ).toEqual(['api']);
    expect(RunSpecPersistence.checkoutFoldersIn(null)).toEqual([]);
  });

  it('rejects checkouts that are not what a run stores', () => {
    expect(() =>
      RunSpecPersistence.checkoutFoldersIn([{ path: 'api' }]),
    ).toThrow(InvalidRunSpecError);
    expect(() => RunSpecPersistence.checkoutFoldersIn('api')).toThrow(
      InvalidRunSpecError,
    );
  });
});
