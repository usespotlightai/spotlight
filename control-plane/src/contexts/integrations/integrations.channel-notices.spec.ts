import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { Credentials } from '@integrations/application/ports/integration-runtime.port';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import type { OAuth2ClientsPort } from '@integrations/application/ports/oauth2-clients.port';
import { CommentAsAgent } from '@integrations/application/services/comment-as-agent.service';
import { NotifyChannel } from '@integrations/application/services/notify-channel.service';
import { PostsOnce } from '@integrations/application/services/posts-once.service';
import { SaysOnce } from '@integrations/application/services/says-once.service';
import { ChannelNotices } from '@integrations/infrastructure/acl/channel-notices.adapter';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import { WebInboxLinks } from '@integrations/infrastructure/links/web-inbox-links';
import type {
  HttpOutbound,
  OutboundResult,
} from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { clientsFrom } from '@integrations/integrations.clients.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import { valueAt } from '@integrations/integrations.requests.fake-spec';
import {
  callAuthFor,
  injecting,
} from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  EveryScope,
  InMemoryEffects,
} from '@shared-kernel/application/ports/effects.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { ChannelNoticeDto } from '@work/application/ports/channel-notices.port';
import type { TaskLinksPort } from '@work/application/ports/task-links.port';
import { describe, expect, it, vi } from 'vitest';

const taskLinks: TaskLinksPort = {
  taskPage: (slug, teamId, taskId) =>
    `https://app.example/w/${slug}/team/${teamId}/tasks/${taskId}`,
  conversationPage: (slug, conversationId) =>
    `https://app.example/w/${slug}/inbox/${conversationId}`,
  chatPage: (slug, teamId, chatId) =>
    `https://app.example/w/${slug}/team/${teamId}/agent/${chatId}`,
  inboxRequestPage: (slug, inboxRequestId) =>
    `https://app.example/w/${slug}/inbox/${inboxRequestId}`,
  noticePage: (slug, noticeId) =>
    `https://app.example/w/${slug}/inbox/notices/${noticeId}`,
};

type NotifyChannelArgs = ConstructorParameters<typeof NotifyChannel>;

const channelNotices = (
  defined: NotifyChannelArgs[0],
  runtime: NotifyChannelArgs[1],
  callAuth: NotifyChannelArgs[3],
  links: NotifyChannelArgs[4],
  log: NotifyChannelArgs[5],
  comment: PullRequestPort['comment'] = async () => {},
) =>
  new ChannelNotices(
    new NotifyChannel(
      defined,
      runtime,
      new PostsOnce(
        runtime,
        new InMemoryEffects(),
        new EveryScope(null),
        partial<LoggerPort>({ warn: vi.fn() }),
      ),
      callAuth,
      links,
      log,
      new CommentAsAgent(
        { comment },
        links,
        new SaysOnce(new InMemoryEffects(), new EveryScope(null), log),
      ),
    ),
  );

const expressions = new CelExpressionEngine();

const runtimeWith = (
  outbound: Partial<HttpOutbound>,
  exchange: Partial<OAuth2Exchange> = {},
  clients: OAuth2ClientsPort = clientsFrom(),
) =>
  new CompiledIntegrationRuntime(
    new IntegrationReader(expressions, operationsContaining()),
    partial<HttpOutbound>(outbound),
    clients,
    partial<OAuth2Exchange>(exchange),
    discoveringNothing(),
    callingNoServer(),
    unlimited,
    unscoped,
    noNetwork,
    noFiles,
  );

const SLACK = `
integration: slack
actions:
  post-reply:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ {"channel": target.channel, "thread_ts": target.thread, "text": reply.link != null ? reply.body + "\\n" + reply.link : reply.body} }}'
      expect:
        success: '\${{ response.ok }}'
on:
  chat.replied:
    - action: post-reply
      to:
        channel: '\${{ chat.marks["slack.channel"] }}'
        thread: '\${{ chat.marks["slack.thread_ts"] }}'
`;

const notice = (input: Partial<ChannelNoticeDto> = {}): ChannelNoticeDto => ({
  workspaceId: 'ws_1',
  teamId: 'team_1',
  marks: [
    { kind: 'slack.thread', value: 'C1:1700.1' },
    { kind: 'slack.channel', value: 'C1' },
    { kind: 'slack.thread_ts', value: '1700.1' },
  ],
  body: 'They time out.',
  proposals: [],
  chatId: 'chat_1',
  taskId: null,
  agent: null,
  ...input,
});

const notifying = (definition = SLACK) => {
  const run = vi.fn(
    async (
      _action: unknown,
      _against: Record<string, unknown>,
      _credentials?: Credentials,
    ): Promise<OutboundResult> => ({
      ok: true,
      status: 200,
      response: { ok: true, ts: '1700.2' },
      capture: {},
    }),
  );
  const warn = vi.fn();
  const comment = vi.fn<PullRequestPort['comment']>(async () => {});

  const notices = channelNotices(
    partial<DefinedIntegrationsPort>({
      ofTeam: vi.fn(async () => [defined(definition)]),
    }),
    runtimeWith({ run }),
    callAuthFor(injecting().injection),
    new WebInboxLinks(
      partial<WorkspaceReaderPort>({
        slugOf: vi.fn(async () => 'acme'),
      }),
      taskLinks,
    ),
    { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    comment,
  );

  return { notices, run, warn, comment };
};

const posted = (run: ReturnType<typeof notifying>['run']) =>
  run.mock.calls[0]?.[1];

describe('ChannelNotices', () => {
  it('posts a reply into the thread of the chat, with a link to the chat', async () => {
    const { notices, run } = notifying();

    await notices.notify(notice(), 'chat.replied');

    const action = posted(run);
    expect(valueAt(action, 'target')).toEqual({
      channel: 'C1',
      thread: '1700.1',
    });
    expect(valueAt(action, 'reply')).toEqual({
      body: 'They time out.',
      link: 'https://app.example/w/acme/team/team_1/agent/chat_1',
      proposals: [],
    });
  });

  it('gives an integration the name of the agent that speaks', async () => {
    const { notices, run } = notifying(
      SLACK.replace(
        '"text": reply.link',
        '"username": chat.agent != null ? chat.agent.name : "Spotlight", "text": reply.link',
      ),
    );

    await notices.notify(
      notice({ agent: { id: 'agent_1', name: 'Juno' } }),
      'chat.replied',
    );

    expect(valueAt(posted(run), 'chat')).toMatchObject({
      agent: { name: 'Juno' },
    });
  });

  it('writes what an agent says on the page on GitHub where somebody asked it', async () => {
    const { notices, run, warn, comment } = notifying();
    const said = notice({
      marks: [
        {
          kind: 'github.thread',
          value: 'https://github.com/acme/api/issues/3',
        },
      ],
      agent: { id: 'agent_1', name: 'Juno' },
    });

    await notices.notify(said, 'chat.replied');
    await notices.notify({ ...said, body: '' }, 'chat.run-assigned');

    expect(run).not.toHaveBeenCalled();
    expect(comment.mock.calls).toEqual([
      [
        expect.objectContaining({
          repository: Repository.of('acme/api'),
          number: 3,
        }),
        '**Juno**\n\nThey time out.\n\n[Open in Spotlight](https://app.example/w/acme/team/team_1/agent/chat_1)',
      ],
    ]);

    comment.mockRejectedValueOnce(new TypeError('fetch failed'));
    await notices.notify(said, 'chat.replied');

    expect(warn).toHaveBeenCalledOnce();
  });

  it('links the task a reply is about, over the chat', async () => {
    const { notices, run } = notifying();

    await notices.notify(notice({ taskId: 'task_9' }), 'chat.replied');

    expect(valueAt(posted(run), 'reply', 'link')).toBe(
      'https://app.example/w/acme/team/team_1/tasks/task_9',
    );
  });

  it('runs each action bound to an event, in order', async () => {
    const { notices, run } = notifying(`${SLACK}  chat.run-assigned:
    - action: post-reply
      to:
        channel: '\${{ chat.marks["slack.channel"] }}'
        thread: '\${{ "first" }}'
    - action: post-reply
      to:
        channel: '\${{ chat.marks["slack.channel"] }}'
        thread: '\${{ "second" }}'
`);

    await notices.notify(notice(), 'chat.run-assigned');

    expect(
      run.mock.calls.map((each) => valueAt(each[1], 'target', 'thread')),
    ).toEqual(['first', 'second']);
  });

  it('runs the next action when one fails', async () => {
    const { notices, run, warn } = notifying(`${SLACK}  chat.run-assigned:
    - action: post-reply
      to:
        channel: '\${{ chat.marks["slack.channel"] }}'
        thread: '\${{ "first" }}'
    - action: post-reply
      to:
        channel: '\${{ chat.marks["slack.channel"] }}'
        thread: '\${{ "second" }}'
`);
    run.mockRejectedValueOnce(new Error('Slack is down'));

    await notices.notify(notice(), 'chat.run-assigned');

    expect(run).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        error: { status: 0, output: 'Slack is down' },
      }),
      'A service answered a chat notice with an error',
    );
  });

  it('runs an action bound to the end of a run', async () => {
    const { notices, run } = notifying(`${SLACK}  chat.run-ended:
    - action: post-reply
      to:
        channel: '\${{ chat.marks["slack.channel"] }}'
        thread: '\${{ "over" }}'
`);

    await notices.notify(notice(), 'chat.run-ended');

    expect(valueAt(posted(run), 'target', 'thread')).toBe('over');
  });

  it('gives the open proposals to the action', async () => {
    const { notices, run } = notifying();
    const proposal = { number: 1, title: 'Retry', line: null, station: null };

    await notices.notify(notice({ proposals: [proposal] }), 'chat.replied');

    expect(valueAt(posted(run), 'reply', 'proposals')).toEqual([proposal]);
  });

  it('posts nothing for an event the integration does not bind', async () => {
    const { notices, run } = notifying();

    await notices.notify(notice(), 'chat.refused');

    expect(run).not.toHaveBeenCalled();
  });
});
