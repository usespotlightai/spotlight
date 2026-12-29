import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { OutboundLimitReachedError } from '@integrations/application/errors/outbound-limit-reached.error';
import {
  answering,
  answeringWith,
} from '@integrations/application/ports/lookup-calls.fake-spec';
import type {
  LookupAttempt,
  LookupCalling,
} from '@integrations/application/ports/lookup-calls.port';
import {
  compileIntegration,
  type ReadableIntegration,
} from '@integrations/infrastructure/integrations/integration.compile';
import { WebhookRuntime } from '@integrations/infrastructure/integrations/webhook.runtime';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import {
  credentialsFor,
  signingFor,
} from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const expressions = new CelExpressionEngine();

const ROUTED = `
integration: github
webhook:
  verify:
    token:
      secret: secret.GITHUB_TOKEN
  events:
    - when: '\${{ lookup.label == "bug" }}'
      lookup:
        call: clef.decide
        with:
          text: '\${{ body.issue.title }}'
          labels: [bug, feature]
      raise:
        happening: github.bug
        opens:
          lineRole: delivery
          title: '\${{ lookup.title }}'
        marks:
          - kind: github.issue
            value: '\${{ body.issue.url }}'
`;

const compiled = (text: string): ReadableIntegration => {
  const read = compileIntegration(parseYaml(text), expressions);

  if (!read.ok) {
    throw new Error(read.problems.map((each) => each.reason).join(', '));
  }

  return read.readable;
};

const COUNTED = `
integration: github
webhook:
  verify:
    token:
      secret: secret.GITHUB_TOKEN
  events:
    - forEach: '\${{ body.labels.map(label, {"label": label, "of": size(body.labels)}) }}'
      when: '\${{ item.of > 1 }}'
      raise:
        happening: github.labelled
        marks:
          - kind: github.label
            value: '\${{ item.label }}'
`;

const REQUESTED = `
integration: github
webhook:
  verify:
    token:
      secret: secret.GITHUB_TOKEN
  events:
    - when: '\${{ true }}'
      lookup:
        request:
          method: GET
          url: https://api.github.com/user
        capture:
          who: '\${{ response.login }}'
      raise:
        happening: github.filed
        marks:
          - kind: github.issue
            value: '\${{ body.issue.url }}'
`;

const runtimeCalling = (calling: LookupCalling, text = ROUTED) =>
  new WebhookRuntime(
    compiled(text),
    WorkspaceId.of('ws_1'),
    signingFor(),
    { now: () => new Date(1_700_000_000_000), sleep: async () => {} },
    { keys: async () => new Map() },
    partial<HttpOutbound>({}),
    credentialsFor(),
    unlimited,
    unscoped,
    async () => null,
    () => calling,
  );

const delivered = {
  headers: {},
  body: {
    issue: { title: 'The page crashes', url: 'https://github.com/o/r/1' },
  },
  raw: null,
};

const failing = (attempt: LookupAttempt) =>
  runtimeCalling(answeringWith(attempt).calling).read(delivered);

const NOTHING_READ = { happenings: [], unread: 0, unanswered: [] };

describe('an event that reads each item of a list', () => {
  it('reads items that hold integers CEL counted', async () => {
    const read = await runtimeCalling(answering({}).calling, COUNTED).read({
      headers: {},
      body: { labels: ['bug', 'bug', 'ui'] },
      raw: null,
    });

    expect(
      read.happenings.map((each) =>
        each.correlationKeys.marks.map((mark) => mark.value),
      ),
    ).toEqual([['bug'], ['bug'], ['ui']]);
  });
});

describe('an event whose lookup has an expression without an answer', () => {
  it('raises nothing without what the lookup should have added', async () => {
    const { calling, called } = answering({ label: 'bug', title: 'Crash' });
    const { happenings, unanswered } = await runtimeCalling(
      calling,
      ROUTED.replace(
        '{{ body.issue.title }}',
        `{{ body.issue.title.matches("${LINE_OF_WORDS}") ? "a" : "b" }}`,
      ).replace('{{ lookup.label == "bug" }}', '{{ body.issue.url != "" }}'),
    ).read({
      ...delivered,
      body: { issue: { title: LONG_LINE, url: 'https://github.com/o/r/1' } },
    });

    expect(called).toEqual([]);
    expect(happenings).toEqual([]);
    expect(unanswered).toHaveLength(1);
  });

  it('leaves out only the event that had none, of those read at once', async () => {
    const { happenings, unanswered } = await runtimeCalling(
      answering({}).calling,
      COUNTED.replace(
        '        marks:',
        `        message: '\${{ item.label.matches("${LINE_OF_WORDS}") ? "a" : "b" }}'
        marks:`,
      ),
    ).read({
      headers: {},
      body: { labels: ['bug', LONG_LINE, 'ui'] },
      raw: null,
    });

    expect(
      happenings.map((each) => each.correlationKeys.marks[0]?.value),
    ).toEqual(['bug', 'ui']);
    expect(unanswered).toHaveLength(1);
  });
});

describe('an event whose lookup calls a tool', () => {
  it('calls the tool with the inputs written from the delivery', async () => {
    const { calling, called } = answering({ label: 'bug', title: 'Crash' });

    await runtimeCalling(calling).read(delivered);

    expect(called).toEqual([
      {
        tool: 'clef.decide',
        written: { text: 'The page crashes', labels: ['bug', 'feature'] },
      },
    ]);
  });

  it('raises what the output of the tool lets through, as when reads it', async () => {
    const raised = firstOf(
      (
        await runtimeCalling(
          answering({ label: 'bug', title: 'Crash' }).calling,
        ).read(delivered)
      ).happenings,
    );

    expect(raised?.opens?.title).toBe('Crash');
  });

  it('raises nothing where when turns the output of the tool away', async () => {
    await expect(
      runtimeCalling(answering({ label: 'feature' }).calling).read(delivered),
    ).resolves.toEqual(NOTHING_READ);
  });

  it('raises nothing where the tool fails', async () => {
    await expect(
      failing({
        kind: 'failed',
        usage: null,
        fact: {
          kind: 'upstream',
          status: 503,
          transient: true,
          reason: 'the model is down',
        },
      }),
    ).resolves.toEqual(NOTHING_READ);
  });

  it('raises nothing where the tool takes too long', async () => {
    await expect(
      failing({ kind: 'timed-out', late: Promise.resolve(null) }),
    ).resolves.toEqual(NOTHING_READ);
  });

  it('leaves the event unread where the read reached its limit of lookup calls', async () => {
    await expect(
      failing({ kind: 'limit-reached', limit: 20 }),
    ).resolves.toEqual({ happenings: [], unread: 1, unanswered: [] });
  });

  it('stops reading the delivery where the workspace is over its outbound limit', async () => {
    await expect(
      failing({
        kind: 'failed',
        usage: null,
        fact: { kind: 'over-outbound-limit', perSecond: 10 },
      }),
    ).rejects.toThrow(OutboundLimitReachedError);
  });
});

describe('an event whose lookup sends a request', () => {
  it('leaves the event unread, and sends nothing, where the read reached its limit of lookups', async () => {
    const atLimit: LookupCalling = {
      ...answeringWith({ kind: 'limit-reached', limit: 20 }).calling,
      request: () => false,
    };

    await expect(
      runtimeCalling(atLimit, REQUESTED).read(delivered),
    ).resolves.toEqual({ happenings: [], unread: 1, unanswered: [] });
  });

  it('leaves out only the event whose lookup answered with too much', async () => {
    const many = Array.from({ length: 600 }, () => 'a');
    const { happenings, unanswered } = await runtimeCalling(
      answering({ label: 'bug', title: 'Crash', many }).calling,
      `${ROUTED.trimEnd()}
    - when: '\${{ true }}'
      raise:
        happening: github.seen
        marks:
          - kind: github.issue
            value: '\${{ body.issue.url }}'
`,
    ).read(delivered);

    expect(happenings.map((each) => each.happening)).toEqual(['github.seen']);
    expect(unanswered).toEqual([
      {
        location: 'webhook.events[0].when',
        reason:
          'reads something of which the list lookup.many: has 600 items, and the most that can be read is 512',
      },
    ]);
  });
});
