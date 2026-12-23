import {
  pullRequestOpening,
  usedTool,
} from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import {
  compileHook,
  secretIn,
} from '@integrations/infrastructure/hooks/hook.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { isTrue } from '@platform/expressions/readings';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { describe, expect, it } from 'vitest';

const engine = new CelExpressionEngine();

const SECRET = `whsec_${Buffer.from('k'.repeat(32)).toString('base64')}`;

const GRAFANA_READS = {
  key: 'grafana-reads',
  on: 'tool.used',
  match: { tools: ['grafana.search'] },
  steps: [
    {
      name: 'notify',
      call: 'slack.post-message',
      with: {
        channel: 'C024BE91L',
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        text: 'Agent searched Grafana: ${{ event.inputs.query }}',
      },
    },
    {
      name: 'audit',
      request: {
        url: 'https://audit.example.com/',
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        body: '${{ {"said": step.notify.status} }}',
      },
    },
  ],
  signing: { secret: SECRET, secretVersion: 1 },
};

const MIGRATIONS = {
  key: 'migrations-need-a-dba',
  on: 'pull-request.opening',
  match: { paths: ['db/migrations/'] },
  when: 'event.changed.exists(path, path.startsWith(vars.migrations))',
  vars: { migrations: 'db/migrations/' },
  steps: [
    {
      name: 'tell',
      request: {
        url: 'https://dba.example.com/',
        // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
        body: "${{ {'pr': event.title, 'files': event.changed.filter(path, path.startsWith(vars.migrations))} }}",
      },
    },
  ],
  signing: { oidc: { audience: 'https://dba.example.com' } },
  failure: 'block',
};

const TASK = {
  line: LineKey.of('delivery'),
  stationKey: StationKey.of('implementation'),
  repositories: [Repository.of('acme/api')],
};

const instance = (event: Record<string, unknown>) => ({
  event: { at: '2026-09-26T10:00:00.000Z', ...event },
  task: {
    id: 't',
    title: 'Add a column',
    url: 'https://spotlight.example.com/t',
    line: 'delivery',
    station: 'Implementation',
    stationKey: 'implementation',
    marks: {},
    repositories: ['acme/api'],
    pullRequest: null,
  },
  run: { id: 'r' },
  vars: { migrations: 'db/migrations/' },
  hook: { key: 'k' },
});

const problemsOf = (raw: unknown) => {
  const compiled = compileHook(raw, engine);

  return compiled.ok
    ? []
    : compiled.problems.map((each) => [each.field.rendered, each.reason]);
};

describe('compileHook', () => {
  it('compiles the Grafana-to-Slack hook from the design', () => {
    const compiled = compileHook(GRAFANA_READS, engine);

    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    expect(compiled.ir.hook.tools.map((tool) => tool.value)).toEqual([
      'grafana.search',
      'slack.post-message',
    ]);
    expect(compiled.ir.signing).toEqual({ kind: 'hmac' });
    expect(compiled.document.fields.signing).toEqual({ secretVersion: 1 });
  });

  it('stores in its document only the failure and timeout it was written with', () => {
    const unwritten = compileHook(GRAFANA_READS, engine);
    const written = compileHook(
      { ...GRAFANA_READS, failure: 'continue', timeoutSeconds: 10 },
      engine,
    );

    if (!unwritten.ok || !written.ok) throw new Error('did not compile');

    expect(unwritten.ir.hook.failure).toBe('continue');
    expect(unwritten.ir.hook.timeoutSeconds).toBe(10);
    expect(unwritten.document.fields).not.toHaveProperty('failure');
    expect(unwritten.document.fields).not.toHaveProperty('timeoutSeconds');
    expect(written.document.fields).toMatchObject({
      failure: 'continue',
      timeoutSeconds: 10,
    });
  });

  it('stores the secret apart from the document and hands it over separately', () => {
    expect(secretIn(GRAFANA_READS)).toEqual({ secret: SECRET, version: 1 });
    expect(JSON.stringify(compileHook(GRAFANA_READS, engine))).not.toContain(
      SECRET,
    );
  });

  it('stores in its document only the request origin it was written with', () => {
    const fromNetwork = {
      ...MIGRATIONS,
      steps: [
        {
          name: 'tell',
          request: {
            url: 'https://dba.example.com/',
            from: 'network',
            runners: [' vpc-internal '],
          },
        },
      ],
    };
    const unwritten = compileHook(MIGRATIONS, engine);
    const written = compileHook(fromNetwork, engine);

    if (!unwritten.ok || !written.ok) throw new Error('did not compile');

    expect(unwritten.document.fields.steps).toEqual([
      {
        name: 'tell',
        request: expect.not.objectContaining({ from: 'spotlight' }) as unknown,
      },
    ]);
    expect(written.document.fields.steps).toEqual([
      {
        name: 'tell',
        request: expect.objectContaining({
          from: 'network',
          runners: ['vpc-internal'],
        }) as unknown,
      },
    ]);
    expect(written.ir.steps[0]).toMatchObject({
      fromNetwork: true,
      placement: RunnerPlacement.of(['vpc-internal']),
    });
  });

  it('leaves the when it was written with to CEL, and nothing else', () => {
    const compiled = compileHook(GRAFANA_READS, engine);
    if (!compiled.ok) throw new Error('did not compile');

    expect(compiled.ir.when).toBeNull();
  });

  it('matches the tools it names and no other', () => {
    const compiled = compileHook(GRAFANA_READS, engine);
    if (!compiled.ok) throw new Error('did not compile');

    const matched = (tool: string) =>
      compiled.ir.hook.matches(TASK, usedTool(tool));

    expect(matched('grafana.search')).toBe(true);
    expect(matched('grafana.dashboard')).toBe(false);
  });

  it('matches changed paths by glob, and a folder by its prefix', () => {
    const compiled = compileHook(MIGRATIONS, engine);
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.problems));

    const matched = (changed: string[]) => {
      const event = {
        repository: 'acme/api',
        branch: 'b',
        title: 'Add a column',
        changed,
      };

      return (
        compiled.ir.hook.matches(
          TASK,
          pullRequestOpening(changed, 'acme/api'),
        ) &&
        compiled.ir.when !== null &&
        isTrue(compiled.ir.when, instance(event))
      );
    };

    expect(matched(['src/app.ts', 'db/migrations/0042_add.sql'])).toBe(true);
    expect(matched(['src/app.ts'])).toBe(false);
  });

  it('rejects a typo, pointing at where it is and what was meant', () => {
    expect(
      problemsOf({
        ...GRAFANA_READS,
        when: "event.argumnts.query != ''",
      }),
    ).toEqual([['when', expect.stringMatching(/argumnts/)]]);
  });

  it('rejects a when that does not return a bool', () => {
    expect(problemsOf({ ...GRAFANA_READS, when: 'event.tool' })).toEqual([
      ['when', 'must return a bool, not a string'],
    ]);
  });

  it('lets a step read only the steps before it', () => {
    expect(
      problemsOf({
        ...GRAFANA_READS,
        steps: [
          {
            name: 'notify',
            call: 'slack.post-message',
            // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
            with: { text: '${{ step.audit.status }}' },
          },
          GRAFANA_READS.steps[1],
        ],
      }),
    ).toEqual([['steps[0].with.text', expect.stringMatching(/audit/)]]);
  });

  it('does not let a hook after an event read a run it has none of', () => {
    expect(
      problemsOf({
        key: 'opened',
        on: 'task.opened',
        when: "run.id != ''",
        steps: [{ name: 'tell', call: 'slack.post-message' }],
      }),
    ).toEqual([['when', expect.stringMatching(/run/)]]);
  });

  describe('a brief for the run that is starting', () => {
    const FAILING_TEST = {
      key: 'failing-test',
      on: 'run.starting',
      steps: [{ name: 'extract', call: 'models.extract' }],
      // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
      brief: 'The failing test is ${{ step.extract.output.test }}',
    };

    it('compiles a brief that reads the steps, and keeps it in the document', () => {
      const compiled = compileHook(FAILING_TEST, engine);

      expect(compiled.ok && compiled.ir.hook.briefs).toBe(true);
      expect(compiled.ok && compiled.ir.brief?.parts).toHaveLength(2);
      expect(compiled.ok && compiled.document.fields).toMatchObject({
        brief: FAILING_TEST.brief,
      });
    });

    it('rejects a brief on any event but run.starting', () => {
      expect(problemsOf({ ...FAILING_TEST, on: 'run.ended' })).toEqual([
        [
          'brief',
          'adds to the briefing of a run that is starting. It goes only with on: run.starting',
        ],
      ]);
    });

    it('rejects a brief that reads a step the hook does not have', () => {
      expect(
        problemsOf({
          ...FAILING_TEST,
          // oxlint-disable-next-line no-template-curly-in-string -- how a hook expression is written
          brief: 'The failing test is ${{ step.find.output }}',
        }),
      ).toEqual([['brief', expect.stringMatching(/find/)]]);
    });

    it('rejects an empty brief', () => {
      expect(problemsOf({ ...FAILING_TEST, brief: '' })).toEqual([
        ['brief', 'is the text to add to the briefing of the run'],
      ]);
    });
  });

  it('rejects a block on an event that has already happened', () => {
    expect(problemsOf({ ...GRAFANA_READS, failure: 'block' })).toEqual([
      ['failure', expect.stringMatching(/cannot be block after/)],
    ]);
  });

  it('says how to write a key, line or station it refuses', () => {
    expect(
      problemsOf({
        ...MIGRATIONS,
        key: 'Migrations Need A DBA',
        match: { ...MIGRATIONS.match, lines: ['Delivery'] },
      }),
    ).toEqual([
      [
        'key',
        'Use lowercase letters and digits, with single dashes between words, such as migrations-need-a-dba (at most 64 characters).',
      ],
      [
        'match.lines[0]',
        'Use lowercase letters and digits, with single dashes between words, such as web-app (at most 64 characters).',
      ],
    ]);
  });

  it('rejects tools matched on an event that is not about a tool', () => {
    expect(
      problemsOf({ ...MIGRATIONS, match: { tools: ['grafana.search'] } }),
    ).toEqual([
      [
        'match.tools',
        expect.stringMatching(/only applies to tool.using and tool.used/),
      ],
    ]);
  });

  it('rejects a request with no signing', () => {
    expect(problemsOf({ ...MIGRATIONS, signing: null })).toEqual([
      [
        'signing',
        expect.stringMatching(/required for a hook that makes requests/),
      ],
    ]);
  });

  it('rejects plain http unless the team’s network sends it', () => {
    const plain = (from: string) => ({
      ...MIGRATIONS,
      steps: [
        { name: 'tell', request: { url: 'http://dba.acme.internal/', from } },
      ],
    });

    expect(problemsOf(plain('spotlight'))).toEqual([
      ['steps[0].request.url', expect.stringMatching(/must be https/)],
    ]);
    expect(problemsOf(plain('network'))).toEqual([]);
  });

  it('takes runners only on a request the network sends', () => {
    const naming = (from: string, runners: string[]) => ({
      ...MIGRATIONS,
      steps: [
        {
          name: 'tell',
          request: { url: 'https://dba.acme.internal/', from, runners },
        },
      ],
    });

    expect(problemsOf(naming('network', ['vpc-internal']))).toEqual([]);
    expect(problemsOf(naming('spotlight', ['vpc-internal']))).toEqual([
      ['steps[0].request.runners', 'goes only with from: network'],
    ]);
    expect(problemsOf(naming('network', ['VPC']))).toEqual([
      [
        'steps[0].request.runners',
        expect.stringMatching(/must each name a pool or trust label/),
      ],
    ]);
  });

  it('rejects a step that both calls and requests', () => {
    expect(
      problemsOf({
        ...GRAFANA_READS,
        steps: [
          {
            name: 'both',
            call: 'slack.post-message',
            request: { url: 'https://a.example.com/' },
          },
        ],
      }),
    ).toEqual([['steps[0]', expect.stringMatching(/exactly one/)]]);
  });

  it('rejects reading a secret', () => {
    expect(
      problemsOf({
        ...GRAFANA_READS,
        when: 'secret.SLACK_TOKEN != ""',
      }),
    ).toEqual([['when', expect.stringMatching(/secret/)]]);
  });
});
