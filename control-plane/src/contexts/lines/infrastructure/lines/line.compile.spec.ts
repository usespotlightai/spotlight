import { compileLine } from '@lines/infrastructure/lines/line.compile.fake-spec';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { describe, expect, it } from 'vitest';

const DELIVERY = {
  key: 'delivery',
  name: 'Default',
  stations: [
    {
      key: 'backlog',
      name: 'Backlog',
      kind: 'backlog',
      passesTo: ['code-review'],
    },
    {
      key: 'code-review',
      name: 'Code Review',
      ends: true,
      prompt: '## Code review\n\nReview it.\n',
    },
    { key: 'completed', name: 'Completed', kind: 'completed' },
  ],
  reactions: [{ happening: 'github.pull_request.merged', to: 'completed' }],
};

const withStation = (at: number, station: Record<string, unknown>) => ({
  ...DELIVERY,
  stations: DELIVERY.stations.map((each, index) =>
    index === at ? station : each,
  ),
});

const problemsOf = (input: unknown) => {
  const compiled = compileLine(input);

  if (compiled.ok) {
    throw new Error('it compiled');
  }

  return compiled.problems;
};

describe('compileLine', () => {
  it('checks a written canary against the terms replays publishes', () => {
    expect(
      problemsOf({ ...DELIVERY, maintenance: { canary: { share: 0.6 } } }),
    ).toEqual([
      expect.objectContaining({
        reason: 'Maintenance canary share must be from 0.2 to 0.5.',
      }),
    ]);
    expect(
      problemsOf({
        ...DELIVERY,
        maintenance: { canary: { onPass: 'deploy' } },
      }).map((each) => dottedOf(each.field)),
    ).toEqual(['maintenance.canary']);
    expect(
      compileLine({
        ...DELIVERY,
        maintenance: { canary: { share: 0.5, onPass: 'merge' } },
      }).ok,
    ).toBe(true);
  });

  it('compiles every station, in the order the line lists them', () => {
    const compiled = compileLine(DELIVERY);

    expect(compiled.ok).toBe(true);
    expect(
      compiled.ok && compiled.line.stations.map((each) => each.key.value),
    ).toEqual(['backlog', 'code-review', 'completed']);
  });

  it('gives every station that runs an agent its change stacks, decisions and memories when the line leaves them out', () => {
    const compiled = compileLine(DELIVERY);

    expect(
      compiled.ok &&
        compiled.line.stations.map((each) => [
          each.diffs,
          each.decisions,
          each.memories,
        ]),
    ).toEqual([
      [false, false, false],
      [true, true, true],
      [false, false, false],
    ]);
  });

  it('keeps a switch off where the line turns it off', () => {
    const compiled = compileLine(
      withStation(1, { ...DELIVERY.stations[1], memories: false }),
    );

    expect(
      compiled.ok && compiled.line.stations.map((each) => each.memories),
    ).toEqual([false, false, false]);
  });

  it('reads a station’s prompt exactly as written, and none where it has none', () => {
    const compiled = compileLine(DELIVERY);

    expect(compiled.ok && compiled.line.stations[1]?.agentPrompt?.value).toBe(
      '## Code review\n\nReview it.\n',
    );
    expect(compiled.ok && compiled.line.stations[0]?.agentPrompt).toBeNull();
  });

  it('points at a line name it rejects', () => {
    for (const name of ['   ', 'n'.repeat(101)]) {
      expect(problemsOf({ ...DELIVERY, name })).toEqual([
        expect.objectContaining({ field: FieldPath.dotted('name') }),
      ]);
    }
  });

  it('rejects a prompt of nothing but space', () => {
    expect(
      problemsOf(
        withStation(1, {
          key: 'code-review',
          name: 'Code Review',
          ends: true,
          prompt: ' \n\n',
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.prompt') });
  });

  it('points at a model it rejects rather than failing the whole line', () => {
    expect(
      problemsOf(
        withStation(1, {
          key: 'code-review',
          name: 'Code Review',
          ends: true,
          harness: 'claude-code',
          model: 'm'.repeat(61),
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.model') });
  });

  it('points at a harness, name or description it rejects rather than failing the whole line', () => {
    const at = (field: string, value: string) =>
      problemsOf(
        withStation(1, {
          key: 'code-review',
          name: 'Code Review',
          ends: true,
          [field]: value,
        }),
      )[0];

    expect(at('harness', 'h'.repeat(61))).toMatchObject({
      field: FieldPath.dotted('stations.1.harness'),
    });
    expect(at('name', '   ')).toMatchObject({
      field: FieldPath.dotted('stations.1.name'),
    });
    expect(at('description', 'd'.repeat(501))).toMatchObject({
      field: FieldPath.dotted('stations.1.description'),
    });
  });

  it('reads a station’s judge and its alerts in the order they were written', () => {
    const compiled = compileLine(
      withStation(1, {
        ...DELIVERY.stations[1],
        judge: {
          claims: ['It keeps the change small.'],
        },
        alerts: [
          { measure: 'sent_back_rate', risesBy: 0.2, over: 20 },
          { measure: 'cost_per_run', above: 2, over: 10 },
          { measure: 'accepted_rate', fallsBy: 0.1, over: 20 },
          { measure: 'merged_rate', below: 0.4, over: 20 },
        ],
      }),
    );
    const judged = compiled.ok ? compiled.line.stations[1] : undefined;

    expect(judged?.judge).toMatchObject({
      claims: ['It keeps the change small.'],
      passThreshold: 1,
    });
    expect(judged?.alerts.map((each) => each.measure)).toEqual([
      'sent_back_rate',
      'cost_per_run',
      'accepted_rate',
      'merged_rate',
    ]);
    expect(judged?.alerts[2]).toMatchObject({ fallsBy: 0.1, risesBy: null });
    expect(judged?.alerts[3]).toMatchObject({ below: 0.4, above: null });
    expect(compiled.ok && compiled.line.stations[0]?.judge).toBeNull();
    expect(compiled.ok && compiled.line.stations[0]?.alerts).toEqual([]);
  });

  it('reads a judge of claims, and rejects one with no claims at its claims', () => {
    const compiled = compileLine(
      withStation(1, {
        ...DELIVERY.stations[1],
        judge: {
          claims: ['It adds a test.'],
          passThreshold: 1,
        },
      }),
    );

    expect(compiled.ok && compiled.line.stations[1]?.judge).toMatchObject({
      claims: ['It adds a test.'],
      passThreshold: 1,
    });
    expect(
      problemsOf(
        withStation(1, {
          ...DELIVERY.stations[1],
          judge: {},
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.judge.claims') });
    expect(
      problemsOf(
        withStation(1, {
          ...DELIVERY.stations[1],
          judge: {
            claims: ['A claim.'],
            passThreshold: 2,
          },
        }),
      )[0],
    ).toMatchObject({
      field: FieldPath.dotted('stations.1.judge.passThreshold'),
    });
  });

  it('rejects an alert setting at its own path', () => {
    expect(
      problemsOf(
        withStation(1, {
          ...DELIVERY.stations[1],
          alerts: [
            { measure: 'cost_per_run', above: 2, over: 10 },
            { measure: 'sent_back_rate', risesBy: -0.1, over: 20 },
          ],
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.alerts.1.risesBy') });
    expect(
      problemsOf(
        withStation(1, {
          ...DELIVERY.stations[1],
          alerts: [{ measure: 'merged_rate', below: 1.5, over: 20 }],
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.alerts.0.below') });
  });

  it.each([
    ['no threshold', { measure: 'failed_rate', over: 5 }],
    [
      'two thresholds',
      { measure: 'accepted_rate', fallsBy: 0.1, below: 0.4, over: 5 },
    ],
  ])('rejects an alert with %s at the alert itself', (_, alert) => {
    expect(
      problemsOf(
        withStation(1, {
          ...DELIVERY.stations[1],
          alerts: [alert],
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.alerts.0') });
  });

  it('rejects a judge or alerts at a station where nothing runs', () => {
    expect(
      problemsOf(
        withStation(0, {
          ...DELIVERY.stations[0],
          judge: { claims: ['A claim.'] },
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.0.judge') });
    expect(
      problemsOf(
        withStation(2, {
          ...DELIVERY.stations[2],
          alerts: [{ measure: 'failed_rate', above: 0.1, over: 5 }],
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.2.alerts') });
  });

  it('reads the reactions along with the stations', () => {
    const compiled = compileLine(DELIVERY);

    expect(compiled.ok && compiled.line.reactions).toHaveLength(1);
    expect(compiled.ok && compiled.line.reactions[0]?.to.value).toBe(
      'completed',
    );
  });

  it('fills in what a definition left out', () => {
    const compiled = compileLine(DELIVERY);
    const completed = compiled.ok ? compiled.line.stations[2] : undefined;

    expect(completed?.key.value).toBe('completed');
    expect([completed?.tools, completed?.passesTo, completed?.ends]).toEqual([
      [],
      [],
      false,
    ]);
  });

  it('reads where a line and its stations may run', () => {
    const compiled = compileLine({
      ...withStation(1, {
        ...DELIVERY.stations[1],
        runners: ['gpu'],
      }),
      runners: ['vpc-internal'],
    });

    expect(compiled.ok && compiled.line.placement.requiredLabels).toEqual([
      'vpc-internal',
    ]);
    expect(
      compiled.ok && compiled.line.stations[1]?.placement.requiredLabels,
    ).toEqual(['gpu']);
    expect(compiled.ok && compiled.line.stations[0]?.placement.isAnywhere).toBe(
      true,
    );
  });

  it('reads the store a line keeps its working copies in, and any store where it names none, for the workspace’s store to fill in', () => {
    const named = compileLine({
      ...DELIVERY,
      workingCopies: { store: 'pando-eu' },
    });
    const unnamed = compileLine(DELIVERY);

    expect(named.ok && named.line.placement.workingCopies.toParts()).toEqual({
      kind: 'store',
      store: 'pando-eu',
    });
    expect(
      unnamed.ok && unnamed.line.placement.workingCopies.toParts(),
    ).toEqual({ kind: 'any' });
  });

  it('points at a working copy store it rejects', () => {
    expect(
      dottedOf(
        problemsOf({ ...DELIVERY, workingCopies: { store: ' ' } })[0]?.field,
      ),
    ).toBe('workingCopies.store');
  });

  it('points at runners a station names twice', () => {
    expect(
      dottedOf(
        problemsOf(
          withStation(1, { ...DELIVERY.stations[1], runners: ['gpu', 'gpu'] }),
        )[0]?.field,
      ),
    ).toBe('stations.1.runners');
  });

  it('points at an empty runner the line names', () => {
    expect(
      dottedOf(problemsOf({ ...DELIVERY, runners: [' '] })[0]?.field),
    ).toBe('runners');
  });

  it('reads how many warm sandboxes a line keeps, 0 where it names none', () => {
    const compiled = compileLine({ ...DELIVERY, warmSandboxes: 2 });
    const unnamed = compileLine(DELIVERY);

    expect(compiled.ok && compiled.line.warmSandboxes.value).toBe(2);
    expect(unnamed.ok && unnamed.line.warmSandboxes.value).toBe(0);
  });

  it.each([-1, 6, 1.5])('points at warm sandboxes of %d', (warmSandboxes) => {
    expect(dottedOf(problemsOf({ ...DELIVERY, warmSandboxes })[0]?.field)).toBe(
      'warmSandboxes',
    );
  });

  it('reads the default assignee a line names, without surrounding space, and none where it names none', () => {
    const compiled = compileLine({
      ...DELIVERY,
      defaultAssignee: ' ada@example.com ',
    });
    const unnamed = compileLine(DELIVERY);

    expect(compiled.ok && compiled.line.defaultAssignee?.email).toBe(
      'ada@example.com',
    );
    expect(unnamed.ok && unnamed.line.defaultAssignee).toBeNull();
  });

  it.each([
    ['', 'Default assignee is the email of a team member, and it is empty.'],
    ['  ', 'Default assignee is the email of a team member, and it is empty.'],
    [
      'ada',
      'Default assignee must be an email address, like ada@example.com, not "ada".',
    ],
  ])('points at a default assignee of "%s"', (defaultAssignee, reason) => {
    const [problem] = problemsOf({ ...DELIVERY, defaultAssignee });

    expect(dottedOf(problem.field)).toBe('defaultAssignee');
    expect(problem.reason).toBe(reason);
  });

  it('reads the default agent a line names, without surrounding space, and none where it names none', () => {
    const compiled = compileLine({ ...DELIVERY, defaultAgent: ' juno ' });
    const unnamed = compileLine(DELIVERY);

    expect(compiled.ok && compiled.line.defaultAgent?.key).toBe('juno');
    expect(unnamed.ok && unnamed.line.defaultAgent).toBeNull();
  });

  it.each(['', 'Juno the First'])(
    'points at a default agent of "%s"',
    (defaultAgent) => {
      const [problem] = problemsOf({ ...DELIVERY, defaultAgent });

      expect(dottedOf(problem.field)).toBe('defaultAgent');
    },
  );

  it('reads the threshold a planned change is checked against, filling in what it leaves out', () => {
    const compiled = compileLine({
      ...DELIVERY,
      replayCheck: { maxRegressions: 2, currency: 'eur' },
    });

    expect(compiled.ok && compiled.line.replayCheck).toMatchObject({
      maxRegressions: 2,
      ceiling: 10,
      currency: 'EUR',
    });
    const unchecked = compileLine(DELIVERY);

    expect(unchecked.ok && unchecked.line.replayCheck).toBeNull();
  });

  it('points at the threshold setting it rejects', () => {
    expect(
      dottedOf(
        problemsOf({ ...DELIVERY, replayCheck: { maxRegressions: 1.5 } })[0]
          ?.field,
      ),
    ).toBe('replayCheck.maxRegressions');
    expect(
      dottedOf(
        problemsOf({ ...DELIVERY, replayCheck: { ceiling: 1_001 } })[0]?.field,
      ),
    ).toBe('replayCheck.ceiling');
    expect(
      dottedOf(
        problemsOf({ ...DELIVERY, replayCheck: { currency: 'dollars' } })[0]
          ?.field,
      ),
    ).toBe('replayCheck.currency');
  });

  it('reads the line’s search policy, filling in what it leaves out, and none when it has none', () => {
    const compiled = compileLine({
      ...DELIVERY,
      search: {
        monthlyCeiling: 100,
        currency: 'eur',
        period: '36h',
        cooldown: '1d',
        requestsPerDay: 5,
        catastropheMargin: 0.2,
        gateTasks: 8,
        gateWaitDays: 28,
        keep: ['model'],
      },
    });

    expect(compiled.ok && compiled.line.search?.toPrimitives()).toEqual({
      enabled: true,
      monthlyCeiling: 100,
      canaryMonthlyCeiling: null,
      currency: 'EUR',
      ceiling: null,
      period: '36h',
      onAlert: true,
      cooldown: '1d',
      requestsPerDay: 5,
      catastropheMargin: 0.2,
      gateTasks: 8,
      gateWaitDays: 28,
      keep: ['model'],
    });

    const unset = compileLine(DELIVERY);

    expect(unset.ok && unset.line.search).toBeNull();
  });

  it('points at the search setting it rejects', () => {
    const at = (search: object) =>
      dottedOf(problemsOf({ ...DELIVERY, search })[0]?.field);

    expect(at({ ceiling: 0 })).toBe('search.ceiling');
    expect(at({ monthlyCeiling: 5, ceiling: 6 })).toBe('search.ceiling');
    expect(at({ currency: 'dollars' })).toBe('search.currency');
    expect(at({ period: '30m' })).toBe('search.period');
    expect(at({ cooldown: 'weekly' })).toBe('search.cooldown');
    expect(at({ onAlert: 'yes' })).toBe('search.onAlert');
    expect(at({ period: '2d' })).toBe('search.cooldown');
    expect(at({ requestsPerDay: 0 })).toBe('search.requestsPerDay');
    expect(at({ catastropheMargin: 2 })).toBe('search.catastropheMargin');
    expect(at({ keep: ['judge'] })).toBe('search.keep');
  });

  it('reads a station’s own search settings, and none where it has none', () => {
    const compiled = compileLine(
      withStation(1, {
        ...DELIVERY.stations[1],
        search: {
          enabled: false,
          ceiling: 25,
          agent: { harness: 'claude-code', effort: 'high' },
          iterations: 4,
          objective: 'cost',
          requestsPerDay: 6,
          keep: [],
        },
      }),
    );

    expect(compiled.ok && compiled.line.stations[1]?.search).toMatchObject({
      enabled: false,
      ceiling: 25,
      period: null,
      agent: {
        harness: { value: 'claude-code' },
        model: null,
        effort: { value: 'high' },
      },
      iterations: 4,
      repeats: null,
      objective: 'cost',
      requestsPerDay: 6,
      keep: [],
    });
    expect(compiled.ok && compiled.line.stations[0]?.search).toBeNull();
  });

  it('points at the station search setting it rejects', () => {
    const at = (search: object) =>
      dottedOf(
        problemsOf(withStation(1, { ...DELIVERY.stations[1], search }))[0]
          ?.field,
      );

    expect(at({ iterations: 11 })).toBe('stations.1.search.iterations');
    expect(at({ repeats: 0 })).toBe('stations.1.search.repeats');
    expect(at({ requestsPerDay: 21 })).toBe('stations.1.search.requestsPerDay');
    expect(at({ keep: ['name'] })).toBe('stations.1.search.keep');
    expect(at({ objective: 'speed' })).toBe('stations.1.search.objective');
    expect(at({ cooldown: '10m' })).toBe('stations.1.search.cooldown');
    expect(at({ agent: { harness: ' ' } })).toBe(
      'stations.1.search.agent.harness',
    );
    expect(at({ agent: { harness: 'claude-code', effort: 'huge' } })).toBe(
      'stations.1.search.agent.effort',
    );
    expect(at({ ceiling: 1_001 })).toBe('stations.1.search.ceiling');
    expect(at({ period: '1d' })).toBe('stations.1.search.cooldown');
  });

  it('points at a station ceiling the line’s lowered monthly ceiling no longer allows', () => {
    expect(
      dottedOf(
        problemsOf({
          ...withStation(1, {
            ...DELIVERY.stations[1],
            search: { ceiling: 30 },
          }),
          search: { monthlyCeiling: 20 },
        })[0]?.field,
      ),
    ).toBe('stations.1.search.ceiling');
  });

  it('rejects search settings at a station where nothing runs', () => {
    expect(
      dottedOf(
        problemsOf(
          withStation(0, {
            ...DELIVERY.stations[0],
            search: { enabled: true },
          }),
        )[0]?.field,
      ),
    ).toBe('stations.0.search');
  });

  it('reads where the line’s Terraform lives, taking no source as none', () => {
    const compiled = compileLine({
      ...DELIVERY,
      source: { repository: 'acme/platform', path: 'teams/core/delivery.tf' },
    });

    expect(compiled.ok && compiled.line.source?.repository.value).toBe(
      'acme/platform',
    );
    expect(compiled.ok && compiled.line.source?.path).toBe(
      'teams/core/delivery.tf',
    );
    for (const unset of [DELIVERY, { ...DELIVERY, source: null }]) {
      const read = compileLine(unset);

      expect(read.ok && read.line.source).toBeNull();
    }
  });

  it('points at the source setting it rejects', () => {
    const at = (source: object) =>
      dottedOf(problemsOf({ ...DELIVERY, source })[0]?.field);

    expect(at({ repository: 'platform', path: 'main.tf' })).toBe(
      'source.repository',
    );
    expect(at({ repository: 'acme/platform', path: '/main.tf' })).toBe(
      'source.path',
    );
    expect(at({ repository: 'acme/platform', path: 'teams/../main.tf' })).toBe(
      'source.path',
    );
    expect(at({ repository: 'acme/platform', path: 'teams/core.md' })).toBe(
      'source.path',
    );
    expect(at({ repository: 'acme/platform', path: 'teams//core.tf' })).toBe(
      'source.path',
    );
  });

  it('places every problem at the line it is about', () => {
    expect(problemsOf({ ...DELIVERY, name: '' })[0]).toMatchObject({
      path: 'lines/delivery',
      field: FieldPath.dotted('name'),
    });
  });

  it('places a line whose key is unusable at the lines themselves', () => {
    expect(problemsOf({ ...DELIVERY, key: 'Not A Key' })[0]).toMatchObject({
      path: 'lines',
      field: FieldPath.dotted('key'),
    });
  });

  it('rejects a line with no stations', () => {
    expect(dottedOf(problemsOf({ ...DELIVERY, stations: [] })[0]?.field)).toBe(
      'stations',
    );
  });

  it('places a problem with a station’s fields at that station', () => {
    expect(
      problemsOf(withStation(2, { key: 'completed', kind: 'completed' }))[0],
    ).toMatchObject({
      path: 'lines/delivery',
      field: FieldPath.dotted('stations.2.name'),
    });
  });

  it('places a problem with how a station passes on at that station', () => {
    expect(
      problemsOf(
        withStation(0, {
          key: 'backlog',
          name: 'Backlog',
          kind: 'backlog',
          passesTo: ['backlog'],
        }),
      )[0],
    ).toMatchObject({
      path: 'lines/delivery',
      field: FieldPath.dotted('stations.0.passesTo'),
    });
  });

  it('places a problem with what a station enables at that station', () => {
    expect(
      problemsOf(
        withStation(1, {
          key: 'code-review',
          name: 'Code Review',
          ends: true,
          tools: ['pull-request', 'pull-request'],
        }),
      )[0],
    ).toMatchObject({
      path: 'lines/delivery',
      field: FieldPath.dotted('stations.1.tools'),
    });
  });

  it('places a problem with a reaction at that reaction', () => {
    expect(
      problemsOf({
        ...DELIVERY,
        reactions: [
          ...DELIVERY.reactions,
          { happening: 'github.checks.failed', to: 'nowhere' },
        ],
      })[0],
    ).toMatchObject({
      path: 'lines/delivery',
      field: FieldPath.dotted('reactions.1.to'),
    });
  });

  it('keeps a station check of many lines as written', () => {
    const script = 'set -e\nif [ -f Makefile ]; then\n  make check\nfi\n';
    const compiled = compileLine(
      withStation(1, { ...DELIVERY.stations[1], check: script, diffs: true }),
    );

    expect(compiled.ok && compiled.line.stations[1]?.check?.value).toBe(script);
  });

  it('points at a station check longer than 65536 characters', () => {
    expect(
      problemsOf(
        withStation(1, {
          ...DELIVERY.stations[1],
          check: 'x'.repeat(65_537),
          diffs: true,
        }),
      )[0],
    ).toMatchObject({ field: FieldPath.dotted('stations.1.check') });
  });

  it('compiles a station that checks its layers while a repository has no setup', () => {
    expect(
      compileLine({
        ...withStation(1, {
          key: 'code-review',
          name: 'Code Review',
          ends: true,
          check: 'npm test',
          diffs: true,
        }),
        repositories: [
          { name: 'acme/api', setup: 'npm ci' },
          { name: 'acme/web' },
        ],
      }).ok,
    ).toBe(true);
  });

  it('places a problem with a repository’s image at that repository', () => {
    expect(
      problemsOf({
        ...DELIVERY,
        repositories: [{ name: 'acme/api', image: 'ghcr.io/acme/api:' }],
      })[0],
    ).toMatchObject({
      path: 'lines/delivery',
      field: FieldPath.dotted('repositories.0.image'),
    });
  });

  it('checks a station’s colour and a reaction’s happening by the same rules the domain keeps', () => {
    expect(
      problemsOf(withStation(1, { ...DELIVERY.stations[1], color: 'blue' }))[0],
    ).toMatchObject({
      field: FieldPath.dotted('stations.1.color'),
      reason: 'is a six digit hex colour, as in #6d78d5',
    });
    expect(
      problemsOf({
        ...DELIVERY,
        reactions: [{ happening: 'merged', to: 'completed' }],
      })[0],
    ).toMatchObject({
      field: FieldPath.dotted('reactions.0.happening'),
      reason: 'names its integration first, as in github.checks.failed',
    });
    expect(
      compileLine(withStation(1, { ...DELIVERY.stations[1], color: '#6D78D5' }))
        .ok,
    ).toBe(true);
  });

  it('fills a threshold for planned changes from the domain defaults, its regression limit left to the station’s noise (R11-F16)', () => {
    const compiled = compileLine({ ...DELIVERY, replayCheck: {} });

    expect(compiled.ok && compiled.line.replayCheck).toMatchObject({
      maxRegressions: null,
      sizedToNoise: true,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    });
  });

  it('keeps a written regression limit of 0 exactly (R11-F16)', () => {
    const compiled = compileLine({
      ...DELIVERY,
      replayCheck: { maxRegressions: 0 },
    });

    expect(compiled.ok && compiled.line.replayCheck).toMatchObject({
      maxRegressions: 0,
      sizedToNoise: false,
    });
  });

  it('places a reaction that two stations claim at that reaction', () => {
    expect(
      problemsOf({
        ...DELIVERY,
        reactions: [
          { happening: 'github.pull_request.merged', to: 'completed' },
          { happening: 'github.pull_request.merged', to: 'code-review' },
        ],
      })[0],
    ).toMatchObject({ field: FieldPath.dotted('reactions.1') });
  });

  it('rejects what is not a line at all', () => {
    expect(problemsOf('version: 1')[0]).toMatchObject({
      path: 'lines',
      field: FieldPath.root(),
    });
  });
});
