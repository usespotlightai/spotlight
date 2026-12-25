import { ContentHash } from '@integrations/domain/value-objects/content-hash.vo';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import {
  compileIntegration,
  writtenOriginOf,
  IntegrationCompiler,
} from '@integrations/infrastructure/integrations/integration.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { firstOf } from '@shared-kernel/domain/item-at';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const expressions = new CelExpressionEngine();

const VERIFY = `  verify:
    hmac:
      algorithm: sha256
      secret: secret.LINEAR_WEBHOOK_SECRET
      header: linear-signature
`;

const EVENTS = `  events:
    - when: \${{ body.type == "Issue" }}
      raise:
        happening: linear.issue.completed
        label: Issue completed
        summary: The issue was moved to Done.
        marks:
          - kind: linear.issue
            value: \${{ body.data.identifier }}
`;

const WHOLE = `integration: linear
webhook:
${VERIFY}${EVENTS}`;

const WITHOUT_VERIFY = `integration: linear
webhook:
${EVENTS}`;

const problems = (text: string) => {
  const read = compileIntegration(parseYaml(text), expressions);

  return read.ok ? [] : read.problems;
};

const complaining = (text: string, about: string) =>
  problems(text).filter((each) =>
    (dottedOf(each.field) ?? '').startsWith(about),
  );

describe('compiling an integration', () => {
  it('takes a happening that continues a chat only with its message and author, and without opening a chat', () => {
    const continuing = (fields: string) =>
      WHOLE.replace(
        '        label: Issue completed\n',
        `        continuesChat: \${{ body.data.title != "" }}\n${fields}`,
      );
    const message = `        message: \${{ body.data.title }}\n`;
    const author = `        author: { email: "\${{ body.actor.email }}" }\n`;
    const about = (text: string) =>
      problems(text).map((each) => dottedOf(each.field));

    expect(about(continuing(message + author))).toEqual([]);
    expect(about(continuing(author))).toEqual([
      'webhook.events.0.raise.message',
    ]);
    expect(about(continuing(message))).toEqual([
      'webhook.events.0.raise.author',
    ]);
    expect(
      about(
        continuing(
          `${message + author}        opens: { chat: { by: { email: "\${{ body.actor.email }}" } } }\n`,
        ),
      ),
    ).toEqual(['webhook.events.0.raise.continuesChat']);
  });

  it('compiles one that is whole', () => {
    const read = compileIntegration(parseYaml(WHOLE), expressions);

    expect(read.ok).toBe(true);
    expect(read.ok && read.readable.integration.key.value).toBe('linear');
    expect(read.ok && read.readable.integration.declares).toHaveLength(1);
    expect(read.ok && read.readable.webhook?.verify.kind).toBe('hmac');
  });

  it('collects the secrets the file reads', () => {
    const read = compileIntegration(parseYaml(WHOLE), expressions);

    expect(
      read.ok &&
        read.readable.integration.credentials.map((each) => each.value),
    ).toEqual(['LINEAR_WEBHOOK_SECRET']);
  });

  it('uses the integration name as its name when the file names none', () => {
    const read = compileIntegration(parseYaml(WHOLE), expressions);

    expect(read.ok && read.readable.integration.name).toBe('linear');
  });

  it('keeps the logo the file names', () => {
    const read = compileIntegration(
      parseYaml(`${WHOLE}logo: https://example.com/linear.svg\n`),
      expressions,
    );

    expect(read.ok && read.readable.integration.logo?.value).toBe(
      'https://example.com/linear.svg',
    );
  });

  it('has no logo when the file names none', () => {
    const read = compileIntegration(parseYaml(WHOLE), expressions);

    expect(read.ok && read.readable.integration.logo).toBeNull();
  });

  describe('says what is wrong, where it is', () => {
    it('rejects a logo that is not an image data URI or an https address', () => {
      expect(
        complaining(`${WHOLE}logo: javascript:alert(1)\n`, 'logo'),
      ).not.toHaveLength(0);
    });

    it('names the integration a problem is in', () => {
      const problem = firstOf(problems(WITHOUT_VERIFY));

      expect(problem?.path).toBe('integrations/linear');
    });

    it('names the integrations themselves where it cannot tell which', () => {
      const problem = firstOf(problems('integration: LINEAR'));

      expect(problem?.path).toBe('integrations');
    });

    it('rejects an integration named catalog, which is the name of Spotlight’s catalog', () => {
      expect(
        complaining(
          WHOLE.replace('integration: linear', 'integration: catalog'),
          'integration',
        ),
      ).not.toHaveLength(0);
    });

    it('rejects what is not an integration at all', () => {
      expect(compileIntegration('linear', expressions)).toMatchObject({
        ok: false,
        problems: [{ path: 'integrations', field: FieldPath.root() }],
      });
    });

    it('points at the field, the way a person would', () => {
      const text = WHOLE.split('\n')
        .filter((each) => !each.includes('happening:'))
        .join('\n');

      expect(
        complaining(text, 'webhook.events.0.raise.happening'),
      ).not.toHaveLength(0);
    });

    it('reports everything wrong at once, not the first thing', () => {
      expect(problems("integration: LINEAR\nname: ''").length).toBeGreaterThan(
        1,
      );
    });

    it('rejects a webhook that would verify nothing', () => {
      expect(complaining(WITHOUT_VERIFY, 'webhook.verify')).not.toHaveLength(0);
    });

    it('rejects an algorithm it does not sign by', () => {
      expect(
        complaining(
          WHOLE.replace('algorithm: sha256', 'algorithm: md5'),
          'webhook.verify.hmac.algorithm',
        ),
      ).toHaveLength(1);
    });

    it('rejects a secret named as anything but a secret reference', () => {
      expect(
        complaining(
          WHOLE.replace('secret.LINEAR_WEBHOOK_SECRET', 'my-secret'),
          'webhook.verify.hmac.secret',
        ),
      ).toHaveLength(1);
    });

    it('rejects an integration name that is not one word', () => {
      expect(
        complaining(
          WHOLE.replace('integration: linear', 'integration: Linear'),
          'integration',
        ),
      ).toHaveLength(1);
    });

    it('rejects a word named for another integration', () => {
      const problem = firstOf(
        complaining(
          WHOLE.replace('linear.issue.completed', 'github.issue.completed'),
          'webhook.events.0.raise.happening',
        ),
      );

      expect(problem?.reason).toMatch(/without the linear\. prefix/);
    });

    it('rejects an expression that will not parse', () => {
      const problem = firstOf(
        complaining(
          WHOLE.replace('body.type == "Issue"', 'body.type =='),
          'webhook.events.0.when',
        ),
      );

      expect(problem?.reason).toMatch(/body\.type/);
    });

    it('rejects a rule written as anything but an expression', () => {
      expect(
        complaining(
          // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
          WHOLE.replace('${{ body.type == "Issue" }}', 'body.type'),
          'webhook.events.0.when',
        ),
      ).toHaveLength(1);
    });

    it('rejects a rule that could never find a task', () => {
      const text = WHOLE.split('\n')
        .filter(
          (each) =>
            !each.includes('marks:') &&
            !each.includes('kind:') &&
            !each.includes('value:'),
        )
        .join('\n');

      expect(complaining(text, 'webhook.events.0.raise')).not.toHaveLength(0);
    });

    it('rejects an integration with no trigger at all', () => {
      expect(complaining('integration: linear', '')).not.toHaveLength(0);
    });

    it('rejects a mark kind that names no integration', () => {
      expect(
        complaining(
          WHOLE.replace('kind: linear.issue', 'kind: issue'),
          'webhook.events.0.raise.marks.0.kind',
        ),
      ).toHaveLength(1);
    });

    it('rejects an on-binding to an action that is not defined', () => {
      const text = `${WHOLE}on:
  task.asked:
    - action: missing
`;

      expect(complaining(text, 'on.task.asked.0.action')).toHaveLength(1);
    });

    it('rejects an event bound to no action', () => {
      const text = `${WHOLE}on:
  task.asked: []
`;

      expect(complaining(text, 'on.task.asked')[0]?.reason).toMatch(
        /runs at least one action/,
      );
    });

    it('rejects an on-binding to an event Spotlight never raises', () => {
      const text = `${WHOLE}actions:
  post:
    request:
      url: https://example.com
on:
  task.moved:
    - action: post
`;

      const problem = firstOf(
        problems(text).filter(
          (each) => dottedOf(each.field) === 'on.task.moved.0',
        ),
      );

      expect(problem?.reason).toMatch(/must be one of/);
    });
  });

  describe('a polling trigger', () => {
    const POLL = `integration: linear
poll:
  every: 60s
  request:
    method: GET
    url: https://api.linear.app/issues
    auth:
      secrets: [secret.LINEAR_TOKEN]
  cursor: \${{ body.lastId }}
  events:
    - forEach: \${{ body.issues }}
      when: \${{ item.done }}
      raise:
        happening: linear.issue.completed
        label: Issue completed
        summary: The issue was moved to Done.
        marks:
          - kind: linear.issue
            value: \${{ item.id }}
`;

    it('reads the interval as seconds and keeps the request', () => {
      const read = compileIntegration(parseYaml(POLL), expressions);

      expect(read.ok && read.readable.integration.poll?.every).toBe(60);
      expect(read.ok && read.readable.poll?.request.url).toBeDefined();
    });

    it('declares the happening the poll can raise', () => {
      const read = compileIntegration(parseYaml(POLL), expressions);

      expect(
        read.ok &&
          read.readable.integration.declares.map(
            (each) => each.happening.value,
          ),
      ).toEqual(['linear.issue.completed']);
    });

    it('keeps the per-item iteration the poll walks', () => {
      const read = compileIntegration(parseYaml(POLL), expressions);

      expect(read.ok && read.readable.poll?.events[0]?.forEach).toBeDefined();
    });

    it('collects the token the request reads', () => {
      const read = compileIntegration(parseYaml(POLL), expressions);

      expect(
        read.ok &&
          read.readable.integration.credentials.map((each) => each.value),
      ).toEqual(['LINEAR_TOKEN']);
    });
  });

  describe('a schedule trigger', () => {
    const withCron = (cron: string, action = 'digest') => `integration: linear
schedule:
  cron: '${cron}'
  action: ${action}
actions:
  digest:
    request:
      method: POST
      url: https://api.linear.app/digest
`;

    it('keeps the cron and the action it runs', () => {
      const read = compileIntegration(
        parseYaml(withCron('0 9 * * *')),
        expressions,
      );

      expect(read.ok && read.readable.integration.schedule?.cron.value).toBe(
        '0 9 * * *',
      );
      expect(read.ok && read.readable.integration.schedule?.action.name).toBe(
        'digest',
      );
    });

    it('rejects a cron that is not a cron', () => {
      expect(complaining(withCron('not a cron'), 'schedule.cron')).toHaveLength(
        1,
      );
    });

    it('rejects a schedule whose action is not defined', () => {
      expect(
        complaining(withCron('0 9 * * *', 'missing'), 'schedule.action'),
      ).toHaveLength(1);
    });
  });

  describe('an oauth2 connection', () => {
    const WHOLE_OAUTH = `integration: slack
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
    scopes:
      - chat:write
    identity: \${{ response.team.name }}
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: \${{ true }}
      raise:
        happening: slack.app_mention
        marks:
          - kind: slack.thread
            value: \${{ body.event.ts }}
`;

    it('keeps the endpoints and scopes it links through', () => {
      const read = compileIntegration(parseYaml(WHOLE_OAUTH), expressions);

      expect(read.ok && read.readable.connection?.oauth2).toMatchObject({
        discoverAt: null,
        token: 'https://slack.com/api/oauth.v2.access',
      });
      expect(read.ok && read.readable.connection?.oauth2?.scopes).toEqual([
        'chat:write',
      ]);
      expect(
        read.ok && read.readable.connection?.oauth2?.identity,
      ).not.toBeNull();
    });

    it('keeps the team’s own client, and counts its secret as a credential', () => {
      const read = compileIntegration(
        parseYaml(
          WHOLE_OAUTH.replace(
            '    scopes:\n',
            '    client:\n      id: own-client\n      secret: secret.SLACK_CLIENT_SECRET\n    scopes:\n',
          ),
        ),
        expressions,
      );

      expect(read.ok && read.readable.connection?.oauth2).toMatchObject({
        client: { id: 'own-client', secret: 'SLACK_CLIENT_SECRET' },
      });
      expect(
        read.ok &&
          read.readable.integration.credentials.map((each) => each.value),
      ).toContain('SLACK_CLIENT_SECRET');
    });

    it('refuses its own client together with a registration endpoint', () => {
      expect(
        complaining(
          WHOLE_OAUTH.replace(
            '    scopes:\n',
            '    registration: https://slack.com/oauth/register\n    client:\n      id: own-client\n    scopes:\n',
          ),
          'connection.oauth2.client',
        ).map((each) => each.reason),
      ).toContainEqual(expect.stringMatching(/names its own client/));
    });

    it('refuses PKCE off for a client that has no secret to prove the exchange', () => {
      const pkceOff = (lines: string) =>
        complaining(
          WHOLE_OAUTH.replace(
            '    scopes:\n',
            `    pkce: false\n${lines}    scopes:\n`,
          ),
          'connection.oauth2.pkce',
        ).map((each) => each.reason);

      expect(pkceOff('    client:\n      id: public-client\n')).toContainEqual(
        expect.stringMatching(/only a client with a secret/),
      );
      expect(
        pkceOff('    registration: https://slack.com/oauth/register\n'),
      ).toContainEqual(expect.stringMatching(/only a client with a secret/));
      expect(
        pkceOff(
          '    client:\n      id: own-client\n      secret: secret.SLACK_CLIENT_SECRET\n',
        ),
      ).toEqual([]);
      expect(pkceOff('')).toEqual([]);
    });

    it('refuses a key it does not know, so a misspelt pkce never leaves PKCE on', () => {
      expect(
        complaining(
          WHOLE_OAUTH.replace(
            '    scopes:\n',
            '    pcke: false\n    scopes:\n',
          ),
          'connection.oauth2',
        ),
      ).not.toEqual([]);
    });

    it('takes the team’s connection unless it says each requester’s', () => {
      const read = compileIntegration(parseYaml(WHOLE_OAUTH), expressions);
      const requester = compileIntegration(
        parseYaml(
          WHOLE_OAUTH.replace(
            'connection:\n',
            'connection:\n  actsAs: requester\n',
          ).replace(
            '    scopes:\n',
            '    registration: https://slack.com/oauth/register\n    resource: https://mcp.slack.com/\n    scopes:\n',
          ),
        ),
        expressions,
      );

      expect(read.ok && read.readable.integration.actsAs.kind).toBe('team');
      expect(requester.ok && requester.readable.integration.actsAs.kind).toBe(
        'requester',
      );
      expect(
        requester.ok && requester.readable.connection?.oauth2,
      ).toMatchObject({ registration: 'https://slack.com/oauth/register' });
      expect(
        requester.ok && requester.readable.connection?.oauth2?.resource,
      ).toBe('https://mcp.slack.com/');
    });

    it('rejects actsAs requester without oauth2', () => {
      const read = compileIntegration(
        parseYaml(
          WHOLE_OAUTH.replace(
            /connection:\n(.|\n)*?webhook:/,
            'connection:\n  actsAs: requester\nwebhook:',
          ),
        ),
        expressions,
      );

      expect(read.ok).toBe(false);
      expect(
        !read.ok && read.problems.map((each) => each.reason).join(' '),
      ).toMatch(/A person can connect only over oauth2/);
    });

    it('collects a manually-set secret as a credential', () => {
      const manual = `integration: linear
connection:
  manual:
    secrets:
      - secret.LINEAR_TOKEN
poll:
  every: 60s
  request:
    method: GET
    url: https://api.linear.app/issues
  events:
    - when: \${{ true }}
      raise:
        happening: linear.issue.completed
        marks:
          - kind: linear.issue
            value: \${{ body.id }}
`;
      const read = compileIntegration(parseYaml(manual), expressions);

      expect(
        read.ok &&
          read.readable.integration.credentials.map((each) => each.value),
      ).toContain('LINEAR_TOKEN');
    });
  });

  describe('an event that looks up and assigns', () => {
    const WITH_LOOKUP = `integration: slack
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: \${{ true }}
      lookup:
        request:
          method: GET
          url: https://slack.com/api/users.info
          query:
            user: \${{ body.event.user }}
          auth:
            secrets: [secret.SLACK_BOT_TOKEN]
        capture:
          email: \${{ response.user.profile.email }}
      raise:
        happening: slack.app_mention
        opens:
          lineRole: delivery
          title: \${{ body.event.text }}
          assignBy:
            email: \${{ email }}
        marks:
          - kind: slack.thread
            value: \${{ body.event.ts }}
`;

    it('compiles the lookup request and its captures', () => {
      const read = compileIntegration(parseYaml(WITH_LOOKUP), expressions);
      const lookup = read.ok ? read.readable.webhook?.events[0]?.lookup : null;

      expect(lookup?.kind === 'request' && lookup.request.url).toBeTruthy();
      expect(
        lookup?.kind === 'request' && lookup.capture.map((each) => each.name),
      ).toEqual(['email']);
    });

    it('compiles the email the opened task is assigned by', () => {
      const read = compileIntegration(parseYaml(WITH_LOOKUP), expressions);

      expect(
        read.ok && read.readable.webhook?.events[0]?.raise.opens?.assignBy,
      ).not.toBeNull();
    });

    it('collects the lookup’s token as a credential', () => {
      const read = compileIntegration(parseYaml(WITH_LOOKUP), expressions);

      expect(
        read.ok &&
          read.readable.integration.credentials.map((each) => each.value),
      ).toContain('SLACK_BOT_TOKEN');
    });
  });

  it('points at the line role or station an event opens on that it refuses, saying how to write it', () => {
    const opening = (lineRole: string, station: string) => `integration: slack
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: \${{ true }}
      raise:
        happening: slack.app_mention
        opens:
          lineRole: ${lineRole}
          station: ${station}
          title: \${{ body.event.text }}
`;

    expect(
      problems(opening('Delivery', 'done')).map((each) => [
        dottedOf(each.field),
        each.reason,
      ]),
    ).toEqual([
      [
        'webhook.events.0.raise.opens.lineRole',
        'Use lowercase letters and digits, with single dashes between words, such as delivery (at most 64 characters).',
      ],
      [
        'webhook.events.0.raise.opens.station',
        'Choose another name. A run names done in its handover to finish its task.',
      ],
    ]);
  });

  describe('an event whose lookup calls a tool', () => {
    const CALLED = `      lookup:
        call: clef.decide
        with:
          text: \${{ body.issue.title }}
`;

    const CALLING = (lookup: string, more = '') => `integration: github
webhook:
  verify:
    token:
      secret: secret.GITHUB_TOKEN
  events:
    - when: \${{ lookup.label == "bug" }}
${lookup}      raise:
        happening: github.issue
        opens:
          lineRole: delivery
          title: \${{ lookup.title }}
        marks:
          - kind: github.issue
            value: \${{ body.issue.url }}
${more}`;

    const OWN = (readOnly: boolean, reads = 'inputs.text') => `actions:
  classify:
    request:
      url: https://models.example.com/classify
      body: '\${{ {"text": ${reads}} }}'
tools:
  classify:
    action: classify
    description: Sorts an issue into a label
    readOnly: ${readOnly}
    inputs:
      text:
        type: string
`;

    const OWN_CALLED = `      lookup:
        call: github.classify
`;

    const reasons = (text: string) =>
      problems(text).map((each) => ({
        at: each.field.rendered,
        reason: each.reason,
      }));

    it('compiles the tool it calls and the inputs it gives', () => {
      const read = compileIntegration(parseYaml(CALLING(CALLED)), expressions);
      const lookup = read.ok ? read.readable.webhook?.events[0]?.lookup : null;

      expect(lookup?.kind === 'call' && lookup.tool.value).toBe('clef.decide');
      expect(lookup?.kind === 'call' && lookup.with.kind).toBe('map');
    });

    it('lets when and raise read the output of the tool as lookup', () => {
      const read = compileIntegration(parseYaml(CALLING(CALLED)), expressions);

      expect(read.ok && read.warnings).toEqual([]);
    });

    it('warns where when reads lookup but the lookup makes a request', () => {
      const requested = `      lookup:
        request:
          url: https://api.github.com/user
        capture:
          label: \${{ response.label }}
`;
      const read = compileIntegration(
        parseYaml(CALLING(requested)),
        expressions,
      );

      expect(
        read.ok && read.warnings.map((each) => each.field.rendered),
      ).toEqual([
        'webhook.events[0].when',
        'webhook.events[0].raise.opens.title',
      ]);
    });

    it('refuses a lookup that names both a request and a call', () => {
      const both = `${CALLED}        request:
          url: https://api.github.com/user
        capture:
          label: \${{ response.label }}
`;

      expect(reasons(CALLING(both))).toContainEqual({
        at: 'webhook.events[0].lookup',
        reason:
          'names exactly one of request and call. A lookup either makes a request or calls a tool',
      });
    });

    it('refuses a lookup that names neither a request nor a call', () => {
      expect(reasons(CALLING('      lookup: {}\n'))).toEqual([
        {
          at: 'webhook.events[0].lookup',
          reason:
            'names exactly one of request and call. A lookup either makes a request or calls a tool',
        },
      ]);
    });

    it('refuses a capture beside a call', () => {
      const captured = `${CALLED}        capture:
          label: \${{ response.label }}
`;

      expect(reasons(CALLING(captured))).toEqual([
        {
          at: 'webhook.events[0].lookup.capture',
          reason:
            'goes only with request. An expression reads the output of the tool as lookup',
        },
      ]);
    });

    it('refuses inputs beside a request', () => {
      const given = `      lookup:
        request:
          url: https://api.github.com/user
        capture:
          label: \${{ response.label }}
        with:
          text: hello
`;

      expect(reasons(CALLING(given))).toEqual([
        {
          at: 'webhook.events[0].lookup.with',
          reason: 'sets inputs for a tool. It goes only with call',
        },
      ]);
    });

    it('refuses a request without a capture', () => {
      const uncaptured = `      lookup:
        request:
          url: https://api.github.com/user
`;

      expect(reasons(CALLING(uncaptured))).toEqual([
        {
          at: 'webhook.events[0].lookup.capture',
          reason: 'names what the lookup keeps from the response',
        },
      ]);
    });

    it('calls a read-only tool of its own integration', () => {
      const read = compileIntegration(
        parseYaml(CALLING(OWN_CALLED, OWN(true))),
        expressions,
      );

      expect(read.ok && read.warnings).toEqual([]);
    });

    it('refuses a call to a tool of its own integration that is not read-only', () => {
      expect(reasons(CALLING(OWN_CALLED, OWN(false)))).toEqual([
        {
          at: 'webhook.events[0].lookup.call',
          reason:
            'calls github.classify, which is not read-only. A lookup calls its tool on every event it reads',
        },
      ]);
    });

    it('refuses a call to a tool its own integration does not offer', () => {
      expect(reasons(CALLING(OWN_CALLED))).toEqual([
        {
          at: 'webhook.events[0].lookup.call',
          reason:
            'names github.classify, which no integration of the team offers',
        },
      ]);
    });

    it('warns where a read-only tool reads the task, which a lookup does not give', () => {
      const read = compileIntegration(
        parseYaml(CALLING(OWN_CALLED, OWN(true, 'task.title'))),
        expressions,
      );

      expect(
        read.ok &&
          read.warnings.map((each) => ({
            at: each.field.rendered,
            reason: each.reason,
          })),
      ).toEqual([
        {
          at: 'actions.classify.request.body',
          reason:
            'does not check: Unknown variable: task. A lookup has no such variable',
        },
      ]);
    });

    it('does not check a read-only tool against a lookup when no lookup calls it', () => {
      const read = compileIntegration(
        parseYaml(CALLING(CALLED, OWN(true, 'task.title'))),
        expressions,
      );

      expect(read.ok && read.warnings).toEqual([]);
    });
  });

  describe('a mark that does not find a task', () => {
    const withAmbient = `integration: slack
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: \${{ true }}
      raise:
        happening: slack.app_mention
        opens:
          lineRole: delivery
          title: \${{ body.event.text }}
        marks:
          - kind: slack.thread
            value: \${{ body.event.ts }}
          - kind: slack.channel
            find: false
            value: \${{ body.event.channel }}
`;

    it('keeps an ambient mark, but not among what finds the task', () => {
      const read = compileIntegration(parseYaml(withAmbient), expressions);
      const marks = read.ok
        ? read.readable.webhook?.events[0]?.raise.marks
        : [];

      expect(marks?.map((each) => `${each.kind.value}:${each.finds}`)).toEqual([
        'slack.thread:true',
        'slack.channel:false',
      ]);
      expect(
        read.ok &&
          read.readable.integration.declares[0]?.finds.map(
            (each) => each.value,
          ),
      ).toEqual(['slack.thread']);
    });

    it('rejects a happening nothing could find a task from', () => {
      const onlyAmbient = `integration: slack
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: \${{ true }}
      raise:
        happening: slack.app_mention
        marks:
          - kind: slack.channel
            find: false
            value: \${{ body.event.channel }}
`;

      expect(problems(onlyAmbient)).not.toHaveLength(0);
    });
  });

  describe('an expression that does not check against what it may read', () => {
    const warnings = (text: string) => {
      const read = compileIntegration(parseYaml(text), expressions);

      return read.ok
        ? read.warnings
        : read.problems.filter((each) => each.isWarning);
    };

    const BINDING = `${WHOLE}actions:
  post:
    request:
      method: POST
      url: https://hooks.example.com/post
      body: '\${{ {"text": ask.body, "thread": target.thread} }}'
on:
  task.asked:
    - action: post
      to:
        thread: \${{ task.marks["slack.thread"] }}
`;

    it('has nothing to say about one that reads only what is there', () => {
      expect(warnings(BINDING)).toEqual([]);
    });

    it('warns about a misspelled field, and still compiles', () => {
      const text = BINDING.replace('task.marks', 'task.makrs');
      const read = compileIntegration(parseYaml(text), expressions);

      expect(read.ok).toBe(true);
      expect(warnings(text)).toHaveLength(1);
      expect(warnings(text)[0]?.field.rendered).toBe(
        'on["task.asked"][0].to.thread',
      );
      expect(warnings(text)[0]?.reason).toMatch(
        /No such key: makrs\. Did you mean task\.marks\?/,
      );
    });

    it('suggests the name that is there nearest one that is not', () => {
      const warning = firstOf(
        warnings(BINDING.replace('ask.body', 'asked.body')),
      );

      expect(dottedOf(warning?.field)).toBe('actions.post.request.body');
      expect(warning?.reason).toMatch(
        /Unknown variable: asked\. Did you mean ask\?/,
      );
    });

    it('warns about a rule that does not say yes or no', () => {
      const warning = firstOf(
        warnings(WHOLE.replace('body.type == "Issue"', '"Issue"')),
      );

      expect(dottedOf(warning?.field)).toBe('webhook.events.0.when');
      expect(warning?.reason).toBe(
        'does not check: must return a bool, not a string',
      );
    });

    it('lets a rule that walks a list read each item, and nothing else', () => {
      const list = WHOLE.replace(
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        '    - when: ${{ body.type == "Issue" }}',
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        '    - forEach: ${{ body.issues }}\n      when: ${{ item.done }}',
      );

      expect(warnings(list)).toEqual([]);
      expect(warnings(WHOLE.replace('body.type', 'item.type'))).toHaveLength(1);
    });

    it('warns, at the capture, where a lookup capture shadows a built-in name', () => {
      const shadowing = WHOLE.replace(
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        '    - when: ${{ body.type == "Issue" }}',
        `    - when: \${{ body.type == "Issue" }}
      lookup:
        request:
          url: https://api.linear.app/graphql
        capture:
          body: \${{ response.data }}
          issue: \${{ response.issue }}`,
      );

      expect(
        warnings(shadowing).map((each) => ({
          at: each.field.rendered,
          reason: each.reason,
        })),
      ).toEqual([
        {
          at: 'webhook.events[0].lookup.capture.body',
          reason: 'shadows the built-in body',
        },
      ]);
    });

    describe('read by a binding', () => {
      const POSTED = (body: string, on: string) => `integration: slack
actions:
  post:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"text": ${body}} }}'
${on ? `on:\n${on}` : ''}`;
      const bound = (event: string, to = '"C1"') => `  ${event}:
    - action: post
      to:
        channel: '\${{ ${to} }}'
`;
      const warnedAt = (text: string) =>
        warnings(text).map((each) => [each.field.rendered, each.reason]);

      it('warns about what another kind of event gives, where the binding reads it', () => {
        expect(
          warnedAt(
            POSTED('notice.headline', bound('notice.raised', 'task.title')),
          ),
        ).toEqual([
          [
            'on["notice.raised"][0].to.channel',
            'does not check: Unknown variable: task. A notice event has no such variable',
          ],
        ]);
      });

      it('warns about what another kind of event gives, in an action only that binding names', () => {
        expect(warnedAt(POSTED('ask.body', bound('notice.raised')))).toEqual([
          [
            'actions.post.request.body',
            'does not check: Unknown variable: ask. A notice event has no such variable',
          ],
        ]);
      });

      it('checks an action for each kind of event whose bindings name it', () => {
        expect(
          warnedAt(
            POSTED(
              'ask.body',
              bound('task.asked') + bound('inbox-request.opened'),
            ),
          ),
        ).toEqual([
          [
            'actions.post.request.body',
            'does not check: Unknown variable: ask. An inbox request event has no such variable',
          ],
        ]);
      });

      it('lets an action read what every event that calls it gives', () => {
        expect(
          warnedAt(
            POSTED(
              'task.title',
              bound('task.asked') + bound('inbox-request.opened'),
            ),
          ),
        ).toEqual([]);
      });

      it('warns about what another kind of event gives, in a mark', () => {
        expect(
          warnedAt(
            POSTED(
              'task.title',
              `${bound('inbox-request.opened')}      mark:
        - kind: slack.message
          value: '\${{ ask.body }}'
`,
            ),
          ),
        ).toEqual([
          [
            'on["inbox-request.opened"][0].mark[0].value',
            'does not check: Unknown variable: ask. An inbox request event has no such variable',
          ],
        ]);
      });

      it('says nothing of the event about a misspelled field', () => {
        expect(
          warnedAt(POSTED('notice.headlin', bound('notice.raised'))),
        ).toEqual([
          [
            'actions.post.request.body',
            expect.not.stringContaining('notice event') as unknown,
          ],
        ]);
      });

      it('warns about the inputs of a tool, which a binding does not give', () => {
        const tooled = `${POSTED('inputs.text', bound('task.asked'))}tools:
  post:
    description: Post a message
    action: post
    inputs:
      text:
        type: string
`;

        expect(warnedAt(tooled)).toEqual([
          [
            'actions.post.request.body',
            'does not check: Unknown variable: inputs. A task event has no such variable',
          ],
        ]);
      });

      it('lets an action that nothing calls read what any caller gives', () => {
        expect(warnedAt(POSTED('ask.body', ''))).toEqual([]);
      });
    });

    describe('read by a tool or a schedule', () => {
      const ACTED = (body: string, more: string) => `integration: slack
actions:
  post:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"text": ${body}} }}'
${more}`;
      const TOOL = `tools:
  post:
    description: Post a message
    action: post
    inputs:
      text:
        type: string
`;
      const warnedAt = (text: string) =>
        warnings(text).map((each) => [each.field.rendered, each.reason]);

      it('lets a tool’s action read the task and the inputs', () => {
        expect(warnedAt(ACTED('task.title + inputs.text', TOOL))).toEqual([]);
      });

      it('warns about what a tool does not give, in its action', () => {
        expect(warnedAt(ACTED('ask.body', TOOL))).toEqual([
          [
            'actions.post.request.body',
            'does not check: Unknown variable: ask. A tool has no such variable',
          ],
        ]);
      });

      it('warns about what a tool does not give, in its output', () => {
        expect(
          warnedAt(
            ACTED(
              'inputs.text',
              TOOL.replace(
                '    inputs:',
                `    output: '\${{ target.channel }}'\n    inputs:`,
              ),
            ),
          ),
        ).toEqual([
          ['tools.post.output', 'does not check: Unknown variable: target'],
        ]);
      });

      it('warns about the headers of a response, which a tool’s output does not see', () => {
        expect(
          warnedAt(
            ACTED(
              'inputs.text',
              TOOL.replace(
                '    inputs:',
                `    output: '\${{ headers.etag }}'\n    inputs:`,
              ),
            ),
          ),
        ).toEqual([
          ['tools.post.output', 'does not check: Unknown variable: headers'],
        ]);
      });

      it('still reads an integration whose output names the token, and warns that it is not there', () => {
        expect(
          warnedAt(
            ACTED(
              'inputs.text',
              TOOL.replace(
                '    inputs:',
                `    output: '\${{ connection.token }}'\n    inputs:`,
              ),
            ),
          ),
        ).toEqual([
          ['tools.post.output', 'does not check: Unknown variable: connection'],
        ]);
      });

      it('warns about what a schedule does not give, in its action', () => {
        expect(
          warnedAt(
            ACTED(
              'task.title',
              "schedule:\n  cron: '0 9 * * 1'\n  action: post\n",
            ),
          ),
        ).toEqual([
          [
            'actions.post.request.body',
            'does not check: Unknown variable: task. A schedule has no such variable',
          ],
        ]);
      });
    });

    it('warns about a raised word reading a name no lookup captured', () => {
      expect(
        warnings(
          WHOLE.replace(
            // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
            'value: ${{ body.data.identifier }}',
            // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
            'value: ${{ email }}',
          ),
        ),
      ).toHaveLength(1);
    });
  });
});

describe('a request written out', () => {
  const ACTION = `integration: demo
actions:
  post:
    request:
      method: POST
      url: https://hooks.example.com/\${{ target.channel }}/messages
      headers:
        x-line: line-\${{ task.line }}
      auth:
        secrets: [secret.DEMO_TOKEN, secret.DEMO_TOKEN]
      body:
        text: '\${{ ask.body }}'
        thread: '\${{ target.thread }}'
        unfurl: false
        tags: [queue, '\${{ task.line }}']
`;

  const request = (text: string) => {
    const read = compileIntegration(parseYaml(text), expressions);

    return read.ok ? read.readable.actions.get('post') : undefined;
  };

  it('reads each piece into a string, around the text it sits in', () => {
    expect(request(ACTION)?.url.parts).toHaveLength(3);
    expect(request(ACTION)?.headers[0]?.value.parts).toHaveLength(2);
  });

  it('collects each secret that the request injects, once', () => {
    const read = compileIntegration(parseYaml(ACTION), expressions);

    expect(
      read.ok &&
        read.readable.integration.credentials.map((each) => each.value),
    ).toEqual(['DEMO_TOKEN']);
    expect(request(ACTION)?.auth).toEqual({
      kind: 'secrets',
      secrets: [SecretName.of('DEMO_TOKEN')],
    });
  });

  it('rejects a request that reads a secret’s value, rather than injecting it', () => {
    const read = compileIntegration(
      parseYaml(
        ACTION.replace(
          'x-line: line-',
          // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
          'authorization: Bearer ${{ secret.DEMO_TOKEN }}\n        x-line: line-',
        ),
      ),
      expressions,
    );

    expect(read.ok).toBe(false);
    expect(
      !read.ok && read.problems.map((each) => dottedOf(each.field)),
    ).toEqual(['actions.post.request.headers.authorization']);
    expect(!read.ok && read.problems[0]?.reason).toMatch(/auth\.secrets/);
  });

  it('rejects a request that authenticates by a token it would have to read', () => {
    const read = compileIntegration(
      parseYaml(
        ACTION.replace(
          'secrets: [secret.DEMO_TOKEN, secret.DEMO_TOKEN]',
          'token:\n          secret: secret.DEMO_TOKEN',
        ),
      ),
      expressions,
    );

    expect(read.ok).toBe(false);
  });

  it('keeps a body written as a map as the map it is', () => {
    const body = request(ACTION)?.body;

    expect(body?.kind).toBe('map');
    expect(
      body?.kind === 'map' && body.entries.map((each) => each.key),
    ).toEqual(['text', 'thread', 'unfurl', 'tags']);
  });

  it('checks each piece of the body where it sits', () => {
    const read = compileIntegration(
      parseYaml(ACTION.replace('ask.body', 'ask.boddy')),
      expressions,
    );

    expect(
      read.ok && read.warnings.map((each) => dottedOf(each.field)),
    ).toEqual(['actions.post.request.body.text']);
  });
});

describe('the tools an integration offers', () => {
  const PROVIDING = `integration: linear
actions:
  comment:
    request:
      method: POST
      url: https://api.linear.app/graphql
      auth:
        secrets: [secret.LINEAR_API_KEY]
      body:
        query: 'mutation($id: String!, $body: String!) { commentCreate(input: { issueId: $id, body: $body }) { comment { url } } }'
        variables:
          id: '\${{ inputs.issue }}'
          body: '\${{ inputs.body }}'
      capture:
        url: '\${{ response.data.commentCreate.comment.url }}'
tools:
  comment:
    action: comment
    description: Comment on the Linear issue this task came from.
    inputs:
      issue:
        default: '\${{ task.marks["linear.issue"] }}'
      body:
        required: true
        stdin: true
    output: '\${{ capture.url }}'
`;

  const read = (text: string) =>
    compileIntegration(parseYaml(text), expressions);

  it('offers each as a tool named for the integration, with what it takes', () => {
    const compiled = read(PROVIDING);
    const provided = compiled.ok
      ? compiled.readable.integration.writtenTools.find(
          (each) => each.tool.value === 'linear.comment',
        )
      : undefined;

    expect(compiled.ok && compiled.warnings).toEqual([]);
    expect(provided?.description).toBe(
      'Comment on the Linear issue this task came from.',
    );
    expect(
      provided?.inputs.map((each) => [
        each.name,
        each.required,
        each.defaulted,
        each.stdin,
      ]),
    ).toEqual([
      ['issue', false, true, false],
      ['body', true, false, true],
    ]);
  });

  it('keeps the action it runs, and what it answers with', () => {
    const compiled = read(PROVIDING);
    const tool = compiled.ok
      ? compiled.readable.tools.get('comment')
      : undefined;

    expect(
      compiled.ok &&
        compiled.readable.integration.writtenTool(ToolName.of('linear.comment'))
          ?.backing.action,
    ).toBe('comment');
    expect(tool?.output).not.toBeNull();
    expect(tool?.inputs[0]?.default?.parts).toHaveLength(1);
  });

  it('checks what an action reads of its tools’ inputs', () => {
    const compiled = read(PROVIDING.replace('inputs.body', 'inputs.bdy'));

    expect(
      compiled.ok && compiled.warnings.map((each) => dottedOf(each.field)),
    ).toEqual(['actions.comment.request.body.variables.body']);
  });

  it('checks what tells one call of a tool from another against the tool’s inputs', () => {
    const keyed = (expression: string) =>
      read(
        PROVIDING.replace(
          `    output: '\${{ capture.url }}'`,
          `    output: '\${{ capture.url }}'\n    idempotency: '\${{ ${expression} }}'`,
        ),
      );
    const kept = keyed('inputs.issue');
    const misspelt = keyed('inputs.isue');

    expect(kept.ok && kept.warnings).toEqual([]);
    expect(
      kept.ok && kept.readable.tools.get('comment')?.idempotency,
    ).not.toBeNull();
    expect(
      misspelt.ok && misspelt.warnings.map((each) => dottedOf(each.field)),
    ).toEqual(['tools.comment.idempotency']);
  });

  it('rejects a tool whose action is not defined', () => {
    expect(
      complaining(
        PROVIDING.replace('action: comment', 'action: missing'),
        'tools.comment.action',
      ),
    ).toHaveLength(1);
  });

  it('takes a tool as read-only only where the file says so, whatever its action sends', () => {
    const readOnly = (text: string) => {
      const compiled = read(text);

      return (
        compiled.ok &&
        compiled.readable.integration.writtenTool(ToolName.of('linear.comment'))
          ?.readOnly
      );
    };

    expect(readOnly(PROVIDING.replace('method: POST', 'method: GET'))).toBe(
      false,
    );
    expect(
      readOnly(
        PROVIDING.replace(
          '    action: comment',
          '    action: comment\n    readOnly: true',
        ),
      ),
    ).toBe(true);
  });

  it('offers a tool no approval where the file requests none', () => {
    const compiled = read(PROVIDING);

    expect(
      compiled.ok &&
        compiled.readable.integration.writtenTool(ToolName.of('linear.comment'))
          ?.approval,
    ).toBeNull();
  });

  it('reads the approval a tool may only run with, and why', () => {
    const compiled = read(
      PROVIDING.replace(
        '    action: comment\n',
        '    action: comment\n    approval:\n      because: It posts publicly, under the team’s name.\n',
      ),
    );

    expect(compiled.ok && compiled.warnings).toEqual([]);
    expect(
      compiled.ok &&
        compiled.readable.integration.writtenTool(ToolName.of('linear.comment'))
          ?.approval?.because,
    ).toBe('It posts publicly, under the team’s name.');
  });

  it('rejects an input whose schema nests allOf too deep, where it is written', () => {
    const schema = `${'{ allOf: ['.repeat(65)}{ type: string }${'] }'.repeat(65)}`;

    expect(
      complaining(
        PROVIDING.replace(
          'stdin: true',
          `stdin: true\n        schema: ${schema}`,
        ),
        'tools',
      ).map((each) => [dottedOf(each.field), each.reason]),
    ).toEqual([
      [
        'tools.comment.inputs.body.schema',
        'nests allOf more than 64 levels deep',
      ],
    ]);
  });

  describe('a tool enabled on a mark', () => {
    const ENABLED = PROVIDING.replace(
      '    action: comment\n',
      '    action: comment\n    enabledOnMark: linear.issue\n',
    );

    it('reads the mark a task carries to enable it', () => {
      const compiled = read(`${ENABLED}webhook:\n${VERIFY}${EVENTS}`);

      expect(compiled.ok && compiled.warnings).toEqual([]);
      expect(
        compiled.ok &&
          compiled.readable.integration.writtenTool(
            ToolName.of('linear.comment'),
          )?.enabledOnMark?.value,
      ).toBe('linear.issue');
    });

    it('warns where nothing of the integration marks a task with it', () => {
      const compiled = read(ENABLED);

      expect(
        compiled.ok && compiled.warnings.map((each) => dottedOf(each.field)),
      ).toEqual(['tools.comment.enabledOnMark']);
    });

    it('rejects a mark of another integration', () => {
      expect(
        complaining(
          ENABLED.replace(
            'enabledOnMark: linear.issue',
            'enabledOnMark: sentry.issue',
          ),
          'tools.comment',
        ).map((each) => each.reason),
      ).toContainEqual(
        expect.stringContaining('only on a mark of its own integration'),
      );
    });
  });

  it('rejects an approval that says nothing about why', () => {
    expect(
      problems(
        PROVIDING.replace(
          '    action: comment\n',
          '    action: comment\n    approval:\n      because: "  "\n',
        ),
      ),
    ).not.toEqual([]);
  });

  it('rejects a tool that does not say what it is for', () => {
    expect(
      problems(
        PROVIDING.replace(
          '    description: Comment on the Linear issue this task came from.\n',
          '',
        ),
      ).map((each) => dottedOf(each.field)),
    ).toContain('tools.comment.description');
  });
});

describe('type hints', () => {
  const HINTED = `integration: linear
types:
  Issue:
    identifier: string
    assignee: User
    labels: list<string>
  User:
    email: string
webhook:
  verify:
    hmac:
      secret: secret.LINEAR_WEBHOOK_SECRET
      header: linear-signature
  shape:
    type: string
    data: Issue
  events:
    - when: \${{ body.type == "Issue" && "bug" in body.data.labels }}
      raise:
        happening: linear.issue.completed
        marks:
          - kind: linear.issue
            value: \${{ body.data.identifier }}
actions:
  assignee:
    request:
      method: GET
      url: https://api.linear.app/assignee
      response:
        data:
          user: User
      capture:
        email: '\${{ response.data.user.email }}'
`;

  const warnings = (text: string) => {
    const read = compileIntegration(parseYaml(text), expressions);

    return read.ok
      ? read.warnings
      : read.problems.filter((each) => each.isWarning);
  };

  it('has nothing to say where what is read is what the hints say, in whatever order they are written', () => {
    expect(warnings(HINTED)).toEqual([]);
  });

  it('finds a misspelling of what a delivery’s shape says, where it is written', () => {
    const warning = firstOf(
      warnings(HINTED.replace('body.data.identifier', 'body.data.identifer')),
    );

    expect(dottedOf(warning?.field)).toBe(
      'webhook.events.0.raise.marks.0.value',
    );
    expect(warning?.reason).toMatch(/No such key: identifer/);
  });

  it('finds a misspelling of what a response is said to be', () => {
    expect(
      warnings(
        HINTED.replace('response.data.user.email', 'response.data.user.emial'),
      ).map((each) => dottedOf(each.field)),
    ).toEqual(['actions.assignee.request.capture.email']);
  });

  it('says a type it does not know, and checks nothing against the hints', () => {
    const text = HINTED.replace('email: string', 'email: strng').replace(
      'body.data.identifier',
      'body.data.identifer',
    );

    expect(warnings(text).map((each) => dottedOf(each.field))).toEqual([
      'types.User.email',
    ]);
  });

  it('says where types name each other round', () => {
    expect(
      warnings(
        HINTED.replace('email: string', 'email: string\n    boss: Issue'),
      ).map((each) => dottedOf(each.field)),
    ).toContain('types.Issue');
  });

  it('still compiles a file whose hints are wrong', () => {
    expect(
      compileIntegration(
        parseYaml(HINTED.replace('email: string', 'email: strng')),
        expressions,
      ).ok,
    ).toBe(true);
  });
});

describe('IntegrationCompiler', () => {
  it('hands back the integration with the definition it was compiled from', () => {
    const compiled = new IntegrationCompiler(expressions).compile(
      parseYaml(WHOLE),
      null,
    );

    expect(compiled.ok && compiled.integration.key.value).toBe('linear');
    expect(
      compiled.ok && compiled.document.hasValue('integration', 'linear'),
    ).toBe(true);
  });

  it('says what is wrong with one that will not compile', () => {
    expect(
      new IntegrationCompiler(expressions).compile(
        { integration: 'linear' },
        null,
      ),
    ).toMatchObject({ ok: false, problems: [{ path: 'integrations/linear' }] });
  });
});

describe('the tools an API spec provides', () => {
  const PETSTORE = `integration: petstore
name: Petstore
openapi:
  url: https://petstore3.swagger.io/api/v3/openapi.json
  auth:
    secrets: [secret.PETSTORE_KEY]
  tools:
    exclude: [get-*]
    approval:
      add-pet: false
`;

  const HASH = ContentHash.of('d'.repeat(64));

  const operation = (name: string, writes: boolean) =>
    SpecOperation.of({
      name,
      upstream: name,
      description: `Does ${name}.`,
      inputs: [
        {
          name: 'petId',
          schema: InputSchema.ofType('integer'),
          required: true,
          description: null,
        },
      ],
      writes,
      call: {
        kind: 'http',
        method: writes ? 'DELETE' : 'GET',
        server: 'https://petstore3.swagger.io/api/v3',
        path: '/pet/{petId}',
        params: [
          { name: 'petId', in: 'path', style: 'simple', explode: false },
        ],
        body: null,
      },
    });

  const OPERATIONS = {
    hash: HASH,
    operations: [
      operation('find-pet', false),
      operation('add-pet', true),
      operation('delete-pet', true),
      operation('get-inventory', false),
    ],
  };

  const read = (text: string, specOperations = OPERATIONS) =>
    compileIntegration(parseYaml(text), expressions, specOperations);

  it('names the spec it provides tools from, and what it injects to fetch it', () => {
    const compiled = new IntegrationCompiler(expressions).compile(
      parseYaml(PETSTORE),
      null,
    );

    expect(compiled.ok && compiled.spec).toMatchObject({
      kind: 'openapi',
      url: 'https://petstore3.swagger.io/api/v3/openapi.json',
      document: null,
    });
    expect(
      compiled.ok && compiled.spec?.injectedSecrets.map((each) => each.value),
    ).toEqual(['PETSTORE_KEY']);
    expect(
      compiled.ok && compiled.integration.credentials.map((each) => each.value),
    ).toEqual(['PETSTORE_KEY']);
    expect(compiled.ok && compiled.offered.all).toEqual([]);
  });

  it('fingerprints where a spec is fetched from, but not what is provided from it', () => {
    const fingerprint = (text: string) => {
      const compiled = new IntegrationCompiler(expressions).compile(
        parseYaml(text),
        null,
      );

      return compiled.ok ? compiled.spec?.fingerprint : null;
    };

    expect(fingerprint(PETSTORE)).toBe(
      fingerprint(PETSTORE.replace('exclude: [get-*]', 'exclude: []')),
    );
    expect(fingerprint(PETSTORE)).not.toBe(
      fingerprint(PETSTORE.replace('  auth:', '  revision: "2"\n  auth:')),
    );
    expect(fingerprint(PETSTORE)).not.toBe(
      fingerprint(PETSTORE.replace('/v3/openapi.json', '/v3/openapi.yaml')),
    );
  });

  it('offers the operations the filter lets through, needing approval where they write', () => {
    const compiled = read(PETSTORE);

    expect(
      compiled.ok &&
        compiled.generated.map((each) => [
          each.tool.value,
          each.approval?.because ?? null,
        ]),
    ).toEqual([
      ['petstore.find-pet', null],
      ['petstore.add-pet', null],
      ['petstore.delete-pet', 'It changes data in Petstore.'],
    ]);
    expect(
      compiled.ok &&
        compiled.generated.map((each) => each.backing.spec?.operation),
    ).toEqual(['find-pet', 'add-pet', 'delete-pet']);
  });

  it('never takes a tool generated from a spec as read-only, even one that only reads', () => {
    const compiled = read(PETSTORE);

    expect(
      compiled.ok && compiled.generated.map((each) => each.readOnly),
    ).toEqual([false, false, false]);
  });

  it('warns of an approval naming no operation of the description', () => {
    const compiled = read(
      PETSTORE.replace('      add-pet: false', '      add-pets: false'),
    );

    expect(
      compiled.ok &&
        compiled.warnings.map((each) => [each.field.rendered, each.reason]),
    ).toEqual([
      [
        'openapi.tools.approval.add-pets',
        'names add-pets, but no operation of its OpenAPI spec has that name',
      ],
    ]);
  });

  it('lets a hand-written tool of the same name win', () => {
    const compiled = read(`${PETSTORE}actions:
  remove:
    request:
      method: DELETE
      url: https://petstore3.swagger.io/api/v3/pet/1
tools:
  delete-pet:
    action: remove
    description: Remove the pet this task is about.
`);
    const provided = compiled.ok
      ? compiled.readable.integration.writtenTool(
          ToolName.of('petstore.delete-pet'),
        )
      : null;

    expect(provided?.backing.action).toBe('remove');
    expect(
      compiled.ok &&
        compiled.offered.all.filter((each) => each.name === 'delete-pet'),
    ).toHaveLength(1);
  });

  it('takes structured inputs a tool declares by JSON Schema', () => {
    const compiled = read(
      `${PETSTORE}actions:
  search:
    request:
      url: https://petstore3.swagger.io/api/v3/pet/search
      body: \${{ inputs.filter }}
tools:
  search:
    action: search
    description: Search the pets.
    inputs:
      filter:
        schema:
          type: object
          properties:
            name: { type: string }
        description: What to match
      limit:
        type: integer
`,
    );
    const inputs = compiled.ok
      ? compiled.readable.integration.writtenTool(
          ToolName.of('petstore.search'),
        )?.inputs
      : [];

    expect(inputs?.map((each) => [each.name, each.schema.written])).toEqual([
      [
        'filter',
        {
          type: 'object',
          properties: { name: { type: 'string' } },
          description: 'What to match',
        },
      ],
      ['limit', { type: 'integer' }],
    ]);
  });

  it('rejects an input given both a type and a schema', () => {
    expect(
      compileIntegration(
        parseYaml(`${PETSTORE}actions:
  search:
    request:
      url: https://petstore3.swagger.io/api/v3/pet/search
tools:
  search:
    action: search
    description: Search the pets.
    inputs:
      filter:
        type: string
        schema: { type: object }
`),
        expressions,
      ),
    ).toMatchObject({
      ok: false,
      problems: [{ reason: expect.stringMatching(/not both/) as unknown }],
    });
  });

  it('rejects a description that is both read from a url and written out, or two descriptions', () => {
    const problems = (text: string) => {
      const compiled = compileIntegration(parseYaml(text), expressions);

      return compiled.ok ? [] : compiled.problems.map((each) => each.reason);
    };

    expect(
      problems(
        PETSTORE.replace('  auth:', '  document: { openapi: 3.1.0 }\n  auth:'),
      ),
    ).toEqual([expect.stringMatching(/but not both/)]);
    expect(
      problems(`${PETSTORE}graphql:\n  url: https://api.linear.app/graphql\n`),
    ).toEqual([expect.stringMatching(/one API spec/)]);
  });

  it('rejects more tools than a station can choose between, at the filter', () => {
    const many = {
      hash: HASH,
      operations: Array.from({ length: 1001 }, (_, at) =>
        operation(`op-${at}`, false),
      ),
    };
    const compiled = read(PETSTORE, many);

    expect(compiled).toMatchObject({
      ok: false,
      problems: expect.arrayContaining([
        expect.objectContaining({ field: FieldPath.of(['openapi', 'tools']) }),
      ]) as unknown,
    });
  });

  it('counts a GraphQL description as one of the things an integration does', () => {
    expect(
      compileIntegration(
        parseYaml(`integration: linear
graphql:
  url: https://api.linear.app/graphql
  depth: 3
  auth:
    oauth2: {}
`),
        expressions,
      ),
    ).toMatchObject({
      ok: true,
      readable: {
        apiSpec: {
          spec: { kind: 'graphql', depth: 3, connected: true },
          auth: { kind: 'oauth2' },
        },
        integration: {
          tokenGoesTo: { origins: ['https://api.linear.app'] },
        },
      },
    });
  });
});

describe('the tools an MCP server offers', () => {
  const TRACKER = `integration: tracker
name: Tracker
connection:
  oauth2:
    discover: true
mcp:
  url: https://mcp.tracker.example/mcp
  auth:
    oauth2:
      connection: true
  tools:
    approval:
      archive-issue: false
`;

  const tool = (name: string, writes: boolean) =>
    SpecOperation.of({
      name,
      upstream: name.replaceAll('-', '_'),
      description: `Does ${name}.`,
      inputs: [],
      writes,
      call: { kind: 'mcp', tool: name.replaceAll('-', '_') },
    });

  const LISTED = {
    hash: ContentHash.of('e'.repeat(64)),
    operations: [
      tool('search-issues', false),
      tool('delete-issue', true),
      tool('archive-issue', true),
    ],
  };

  it('names the server it lists tools from, connected through its own connection', () => {
    const compiled = new IntegrationCompiler(expressions).compile(
      parseYaml(TRACKER),
      null,
    );

    expect(compiled.ok && compiled.spec).toMatchObject({
      kind: 'mcp',
      url: 'https://mcp.tracker.example/mcp',
      document: null,
      connected: true,
    });
    expect(compiled.ok && compiled.integration.requiresConnection).toBe(true);
  });

  it('requires approval for a tool that writes, unless the definition says not to', () => {
    const compiled = compileIntegration(
      parseYaml(TRACKER),
      expressions,
      LISTED,
    );
    const approval = (name: string) =>
      compiled.ok
        ? compiled.generated.find((each) =>
            each.tool.equals(ToolName.of(`tracker.${name}`)),
          )?.approval?.because
        : undefined;

    expect(approval('search-issues')).toBeUndefined();
    expect(approval('delete-issue')).toBe('It changes data in Tracker.');
    expect(approval('archive-issue')).toBeUndefined();
  });

  it('discovers how to connect from the server it names', () => {
    const compiled = compileIntegration(parseYaml(TRACKER), expressions);

    expect(compiled.ok && compiled.readable.connection?.oauth2).toEqual({
      discoverAt: 'https://mcp.tracker.example/mcp',
      scopes: [],
      identity: null,
      resource: null,
    });
  });

  it('rejects discovery of how to connect without a server to query, or with endpoints already named', () => {
    expect(
      problems(
        TRACKER.replace(
          /mcp:\n[\s\S]*$/,
          'actions:\n  ping:\n    request:\n      url: https://tracker.example/ping\n',
        ),
      ).map((each) => [dottedOf(each.field), each.reason]),
    ).toContainEqual([
      'connection.oauth2',
      expect.stringMatching(/mcp\.url names no MCP server/),
    ]);
    expect(
      problems(
        TRACKER.replace(
          '    discover: true\n',
          '    discover: true\n    token: https://tracker.example/token\n',
        ),
      ).map((each) => each.reason),
    ).toContainEqual(expect.stringMatching(/Unrecognized key: "token"/));
    expect(
      problems(
        TRACKER.replace(
          '    discover: true\n',
          '    discover: true\n    client:\n      id: own-client\n',
        ),
      ).map((each) => each.reason),
    ).toContainEqual(expect.stringMatching(/Unrecognized key: "client"/));
  });
});

describe('an action sent from the network', () => {
  const ACTION = `integration: audit
actions:
  record:
    from: network
    request:
      method: POST
      url: https://audit.internal/records
      auth:
        secrets: [secret.AUDIT_TOKEN]
      capture:
        id: \${{ response.id }}
`;

  const compiled = (text: string) =>
    compileIntegration(parseYaml(text), expressions);

  const action = (text: string) => {
    const read = compiled(text);

    return read.ok ? read.readable.actions.get('record') : undefined;
  };

  const refused = (text: string) => {
    const read = compiled(text);

    return read.ok
      ? []
      : read.problems.map((each) => [dottedOf(each.field), each.reason]);
  };

  it('waits 30 seconds for a host to send it, unless it says how long', () => {
    expect(action(ACTION)?.fromNetwork).toEqual({
      timeoutMs: 30_000,
      placement: RunnerPlacement.anywhere(),
    });
    expect(
      action(
        ACTION.replace(
          'from: network',
          'from: network\n    timeoutSeconds: 45',
        ),
      )?.fromNetwork,
    ).toEqual({ timeoutMs: 45_000, placement: RunnerPlacement.anywhere() });
  });

  it('waits at most a minute', () => {
    expect(
      refused(
        ACTION.replace(
          'from: network',
          'from: network\n    timeoutSeconds: 61',
        ),
      ),
    ).toEqual([['actions.record.timeoutSeconds', 'is 1 to 60 seconds']]);
  });

  it('is sent from Spotlight unless it says otherwise', () => {
    expect(
      action(ACTION.replace('    from: network\n', ''))?.fromNetwork,
    ).toBeNull();
  });

  it('says how long to wait only when it is sent from the network', () => {
    expect(
      refused(ACTION.replace('from: network', 'timeoutSeconds: 10')),
    ).toEqual([
      [
        'actions.record.timeoutSeconds',
        expect.stringContaining('Only an action sent from the network has it'),
      ],
    ]);
  });

  it('cannot use an OAuth connection', () => {
    expect(
      refused(
        ACTION.replace(
          'secrets: [secret.AUDIT_TOKEN]',
          'oauth2:\n          connection: true',
        ),
      ),
    ).toEqual([
      [
        'actions.record.request.auth',
        expect.stringContaining('cannot use an OAuth connection'),
      ],
    ]);
  });

  it('cannot set a Host header', () => {
    expect(
      refused(
        ACTION.replace(
          '      auth:\n',
          '      headers:\n        Host: admin.internal\n      auth:\n',
        ),
      ),
    ).toEqual([
      [
        'actions.record.request.headers.Host',
        expect.stringContaining('is a Host header'),
      ],
    ]);
    expect(
      action(
        ACTION.replace('    from: network\n', '').replace(
          '      auth:\n',
          '      headers:\n        host: audit.internal\n      auth:\n',
        ),
      )?.fromNetwork,
    ).toBeNull();
  });

  it('injects secrets only into an https request', () => {
    expect(
      refused(
        ACTION.replace('https://audit.internal', 'http://audit.internal'),
      ),
    ).toEqual([
      [
        'actions.record.request.url',
        expect.stringContaining(
          'Egress injects secrets only into https requests',
        ),
      ],
    ]);
    expect(
      action(
        ACTION.replace(
          'https://audit.internal',
          'http://audit.internal',
        ).replace('      auth:\n        secrets: [secret.AUDIT_TOKEN]\n', ''),
      )?.fromNetwork,
    ).toEqual({ timeoutMs: 30_000, placement: RunnerPlacement.anywhere() });
  });

  it('is an action alone: a poll sends its request from Spotlight', () => {
    const read = compiled(`integration: linear
poll:
  every: 60s
  request:
    from: network
    method: GET
    url: https://api.linear.app/issues
  events:
    - forEach: \${{ body.issues }}
      when: \${{ item.done }}
      raise:
        happening: linear.issue.completed
        label: Issue completed
        summary: The issue was moved to Done.
        marks:
          - kind: linear.issue
            value: \${{ item.id }}
`);

    expect(read.ok ? [] : read.problems.map((each) => each.reason)).toEqual([]);
    expect(read.ok && read.readable.poll?.request.fromNetwork).toBeNull();
  });
});

describe('an action that uploads files', () => {
  const ACTION = `integration: slack
actions:
  post:
    uploads:
      each: \${{ ask.attachments }}
      prepare:
        method: GET
        url: https://slack.com/api/files.getUploadURLExternal
        query:
          filename: \${{ file.name }}
        capture:
          url: \${{ response.upload_url }}
      send:
        method: POST
        url: \${{ prepared.url }}
      complete:
        method: POST
        url: https://slack.com/api/files.completeUploadExternal
        body: '\${{ {"files": uploaded.map(each, {"id": each.prepared.id})} }}'
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"text": ask.body, "files": uploaded} }}'
on:
  task.asked:
    - action: post
      to:
        channel: \${{ "C0REQ" }}
`;

  const compiled = (text: string) =>
    compileIntegration(parseYaml(text), expressions);

  const refused = (text: string) => {
    const read = compiled(text);

    return read.ok
      ? []
      : read.problems
          .filter((each) => !each.isWarning)
          .map((each) => [dottedOf(each.field), each.reason]);
  };

  const warned = (text: string) => {
    const read = compiled(text);

    return read.ok
      ? read.warnings
      : read.problems.filter((each) => each.isWarning);
  };

  it('reads the file, what was prepared and what was uploaded, each where it is there', () => {
    expect(warned(ACTION)).toEqual([]);

    const read = compiled(ACTION);
    expect(read.ok && read.readable.actions.get('post')?.uploads).toEqual(
      expect.objectContaining({ complete: expect.anything() as unknown }),
    );
  });

  const READY = ACTION.replace(
    '    request:\n',
    () => `      ready:
        method: GET
        url: https://slack.com/api/files.info
        query:
          file: \${{ prepared.id }}
        expect:
          success: \${{ response.ok }}
        attempts: 5
    request:
`,
  );

  it('checks each file is ready with what was prepared for it', () => {
    expect(warned(READY)).toEqual([]);

    const read = compiled(READY);
    expect(
      read.ok && read.readable.actions.get('post')?.uploads?.ready,
    ).toEqual(expect.objectContaining({ attempts: 5 }));
  });

  it('checks a file 1 to 30 times', () => {
    for (const attempts of ['0', '31']) {
      expect(
        refused(READY.replace('attempts: 5', `attempts: ${attempts}`)),
      ).toEqual([
        ['actions.post.uploads.ready.attempts', 'is 1 to 30 attempts'],
      ]);
    }
  });

  it('checks a file 10 times unless it says otherwise', () => {
    const read = compiled(READY.replace('        attempts: 5\n', ''));

    expect(
      read.ok && read.readable.actions.get('post')?.uploads?.ready?.attempts,
    ).toBe(10);
  });

  it('warns about a file read where no file is there', () => {
    expect(
      warned(ACTION.replace('"text": ask.body', '"text": file.name')).map(
        (each) => each.field.rendered,
      ),
    ).toEqual(['actions.post.request.body']);
  });

  it('warns about a field a file does not have', () => {
    expect(
      warned(
        ACTION.replace(
          `filename: \${{ file.name }}`,
          `filename: \${{ file.nmae }}`,
        ),
      ).map((each) => each.field.rendered),
    ).toEqual(['actions.post.uploads.prepare.query.filename']);
  });

  it('sends the bytes of the file, so the send request has no body', () => {
    expect(
      refused(
        ACTION.replace(
          `url: \${{ prepared.url }}`,
          `url: \${{ prepared.url }}\n        body: hello`,
        ),
      ),
    ).toEqual([
      [
        'actions.post.uploads.send.body',
        expect.stringContaining('Please remove body'),
      ],
    ]);
  });

  it('cannot be sent from the network', () => {
    expect(
      refused(ACTION.replace('  post:\n', '  post:\n    from: network\n')),
    ).toEqual([
      ['actions.post.uploads', expect.stringContaining('cannot read them')],
    ]);
  });

  it('is not sent for a chat event, which has no files', () => {
    expect(refused(ACTION.replace('  task.asked:', '  chat.replied:'))).toEqual(
      [
        [
          'on.chat.replied.0.action',
          expect.stringContaining('A chat event has no files'),
        ],
      ],
    );
  });

  it.each([
    ['inbox-request.opened', 'An inbox request event has no files'],
    ['notice.raised', 'A notice event has no files'],
  ])('is not sent for %s, which has no files', (event, why) => {
    expect(refused(ACTION.replace('  task.asked:', `  ${event}:`))).toEqual([
      [`on.${event}.0.action`, expect.stringContaining(why)],
    ]);
  });

  it('reads a notice where it posts it', () => {
    expect(
      warned(`integration: slack
actions:
  post:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"text": notice.headline + notice.points.join(" ")} }}'
on:
  notice.raised:
    - action: post
      to:
        channel: '\${{ notice.form == "ended" ? "C1" : "C2" }}'
`),
    ).toEqual([]);
  });

  it('reads an inbox request where it posts it', () => {
    expect(
      warned(`integration: slack
actions:
  post:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"text": request.form + " " + task.title} }}'
on:
  inbox-request.opened:
    - action: post
      to:
        channel: '\${{ task.marks["slack.channel"] }}'
      routes:
        delivery: C1
      mark:
        - kind: slack.message
          value: '\${{ "1" }}'
`),
    ).toEqual([]);
  });

  it('refuses mark and routes on a notice event, which has no task', () => {
    expect(
      refused(`integration: slack
actions:
  post:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"text": notice.headline} }}'
on:
  notice.raised:
    - action: post
      to:
        channel: '\${{ "C1" }}'
      routes:
        delivery: C2
`),
    ).toEqual([
      [
        'on.notice.raised.0',
        expect.stringContaining(
          'A notice event has no task to mark and no line to route by',
        ),
      ],
    ]);
  });

  it('is sent only by an event, not by a tool', () => {
    expect(
      refused(
        `${ACTION}tools:
  post-files:
    action: post
    description: Post files.
`,
      ),
    ).toEqual([
      ['tools.post-files.action', expect.stringContaining('uploads files')],
    ]);
  });
});

describe('the hosts that get the connection token', () => {
  it('reads a host only where the definition writes it out', () => {
    expect(writtenOriginOf('https://slack.com/api/chat.postMessage')).toBe(
      'https://slack.com',
    );
    expect(writtenOriginOf('https://API.Linear.app')).toBe(
      'https://api.linear.app',
    );
    expect(writtenOriginOf(`https://slack.com/api/\${{ inputs.method }}`)).toBe(
      'https://slack.com',
    );
    expect(writtenOriginOf(`https://\${{ body.host }}/files`)).toBeNull();
    expect(
      writtenOriginOf(`https://api.\${{ body.region }}.example/x`),
    ).toBeNull();
    expect(writtenOriginOf(`\${{ file.url_private_download }}`)).toBeNull();
  });

  it('reads the port of a host as the request sends it', () => {
    expect(writtenOriginOf('https://api.example:443/x')).toBe(
      'https://api.example',
    );
    expect(writtenOriginOf('http://api.example:80/x')).toBe(
      'http://api.example',
    );
    expect(writtenOriginOf('http://api.example:443/x')).toBe(
      'http://api.example:443',
    );
    expect(writtenOriginOf('https://api.example:8443/x')).toBe(
      'https://api.example:8443',
    );
  });

  it('collects the written hosts of oauth2 requests and of connection.oauth2.hosts', () => {
    const read = compileIntegration(
      parseYaml(`integration: chat
connection:
  oauth2:
    authorize: https://chat.example/oauth/authorize
    token: https://auth.chat.example/oauth/token
    hosts: [files.chat.example]
actions:
  post:
    request:
      url: https://api.chat.example/post
      auth:
        oauth2:
          connection: true
  forward:
    request:
      url: https://\${{ inputs.host }}/post
      inputs:
        host:
          type: string
      auth:
        oauth2:
          connection: true
  ping:
    request:
      url: https://status.example/ping
`),
      expressions,
    );

    if (!read.ok) {
      throw new Error(read.problems.map((each) => each.reason).join(', '));
    }

    expect(read.readable.integration.tokenGoesTo).toEqual(
      TokenDestinations.of({
        origins: ['https://api.chat.example', 'https://files.chat.example'],
        tokenUrl: 'https://auth.chat.example/oauth/token',
      }),
    );
  });

  it.each([
    ['on one line', `\${{ connection }}`],
    ['after a line break', `\${{\nconnection }}`],
    ['after a tab', `\${{\tconnection }}`],
    ['after a text and a line break', `\${{ "Token " +\nconnection }}`],
  ])('names the server of a request that uses the token %s', (_case, text) => {
    for (const request of [
      { headers: { 'x-key': text } },
      { query: { key: text } },
      { method: 'POST', body: { deep: [{ key: text }] } },
    ]) {
      const read = compileIntegration(
        {
          integration: 'chat',
          connection: {
            oauth2: {
              authorize: 'https://auth.chat.example/authorize',
              token: 'https://auth.chat.example/token',
            },
          },
          actions: {
            read: {
              request: { url: 'https://api.chat.example/read', ...request },
            },
          },
        },
        expressions,
      );

      expect(read.ok && read.readable.integration.tokenGoesTo.origins).toEqual([
        'https://api.chat.example',
      ]);
    }
  });

  it('refuses a host that is not a host name', () => {
    expect(
      compileIntegration(
        parseYaml(`integration: chat
connection:
  oauth2:
    authorize: https://chat.example/oauth/authorize
    token: https://chat.example/oauth/token
    hosts: ['https://files.chat.example/']
actions:
  ping:
    request:
      url: https://status.example/ping
`),
        expressions,
      ),
    ).toMatchObject({
      ok: false,
      problems: [
        expect.objectContaining({
          field: FieldPath.of(['connection', 'oauth2', 'hosts', 0]),
          reason: 'names a host, as in files.slack.com',
        }),
      ],
    });
  });
});

describe('an action that reports what its model used', () => {
  const METERED = (usage: string) => `integration: clairic
actions:
  extract:
    request:
      method: POST
      url: https://api.cloudflare.com/client/v4/accounts/acme/ai/run/clairic
      body:
        prompt: '\${{ inputs.text }}'
      capture:
        answer: '\${{ response.result.response }}'
${usage}
tools:
  extract:
    action: extract
    description: Extract the fields of a bug report.
    inputs:
      text:
        required: true
    output: '\${{ capture.answer }}'
`;

  const WORKERS_AI = `    usage:
      inputTokens: '\${{ response.result.usage.prompt_tokens }}'
      outputTokens: '\${{ response.result.usage.completion_tokens }}'
      cost: '\${{ double(response.result.usage.total_tokens) * 0.0000011 }}'
      currency: USD
      model: '\${{ response.result.model }}'`;

  const read = (text: string) =>
    compileIntegration(parseYaml(text), expressions);

  it('reads tokens, cost and the model from the response, with no warning', () => {
    const compiled = read(METERED(WORKERS_AI));
    const usage = compiled.ok
      ? compiled.readable.actions.get('extract')?.usage
      : undefined;

    expect(compiled.ok && compiled.warnings).toEqual([]);
    expect(usage?.inputTokens?.source).toBe(
      'response.result.usage.prompt_tokens',
    );
    expect(usage?.cost).not.toBeNull();
    expect(usage?.currency?.parts).toEqual(['USD']);
  });

  it('reports nothing for an action that reads no usage', () => {
    const compiled = read(METERED(''));

    expect(compiled.ok && compiled.readable.actions.get('extract')?.usage).toBe(
      null,
    );
  });

  it('refuses a cost without its currency, and a currency without a cost', () => {
    expect(
      complaining(
        METERED(`    usage:
      cost: '\${{ response.result.cost }}'`),
        'actions.extract.usage',
      ).map((each) => [dottedOf(each.field), each.reason]),
    ).toEqual([
      [
        'actions.extract.usage.currency',
        'names the currency of cost, as in USD',
      ],
    ]);
    expect(
      complaining(
        METERED(`    usage:
      inputTokens: '\${{ response.result.usage.prompt_tokens }}'
      currency: USD`),
        'actions.extract.usage',
      ).map((each) => each.reason),
    ).toEqual(['goes only with cost']);
  });

  it('refuses usage that reads no tokens and no cost', () => {
    expect(
      complaining(
        METERED(`    usage:
      model: clairic-1`),
        'actions.extract.usage',
      ).map((each) => each.reason),
    ).toEqual(['reads at least one of inputTokens, outputTokens and cost']);
  });

  it('refuses a currency that is no ISO 4217 code', () => {
    expect(
      complaining(
        METERED(`    usage:
      cost: '\${{ response.result.cost }}'
      currency: dollars`),
        'actions.extract.usage.currency',
      ).map((each) => each.reason),
    ).toEqual(['is an ISO 4217 code, as in USD']);
  });

  it('warns about a usage expression that reads what the response scope does not give', () => {
    const compiled = read(
      METERED(`    usage:
      inputTokens: '\${{ body.usage.prompt_tokens }}'`),
    );

    expect(
      compiled.ok && compiled.warnings.map((each) => dottedOf(each.field)),
    ).toEqual(['actions.extract.usage.inputTokens']);
  });

  it('reads more than 100 events of a webhook, and refuses them only where they are saved', () => {
    const having = (events: number) =>
      compileIntegration(
        {
          integration: 'x',
          webhook: {
            verify: { token: { secret: 'secret.X_TOKEN' } },
            events: Array.from({ length: events }, (_, at) => ({
              when: `\${{ true }}`,
              raise: {
                happening: `x.event-${at}`,
                label: 'A',
                summary: 'A.',
                branch: `\${{ body.branch }}`,
              },
            })),
          },
        },
        expressions,
      );
    const [few, many] = [having(100), having(101)];

    expect(few.ok && few.refusedOnSaving).toEqual([]);
    expect(many.ok && many.readable.webhook?.events).toHaveLength(101);
    expect(
      many.ok &&
        many.refusedOnSaving.map((each) => [
          dottedOf(each.field),
          each.reason,
          each.isWarning,
        ]),
    ).toEqual([['webhook.events', 'is at most 100 events', false]]);
    expect(many.ok && many.warnings.map((each) => each.reason)).toEqual([
      'has 101 events. It keeps working, but it can be saved again only with 100 events at most',
    ]);
  });
});
