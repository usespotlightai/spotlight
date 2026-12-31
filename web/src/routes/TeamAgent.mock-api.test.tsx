import { act, render, screen, waitFor, within } from '@testing-library/react';
import { delay } from 'msw';
import {
  type Location,
  type NavigateFunction,
  useLocation,
  useNavigate,
} from 'react-router';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { type InboxNotice, noticeLinkPath } from '@/lib/inbox';
import { api, problem } from '@/mocks/http';
import { openPage } from '@/mocks/scenario';
import { serveMockApi } from '@/mocks/testing';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { QUESTION_THREAD_ID, withAgentPages } from '@/mocks/world/agent-pages';
import { MockApplication } from '@/stories/MockApplication';
import { partial } from '@/test/partial';
import { quietBrowser } from '@/test/signed-in';

vi.mock('@/hooks/api/useSession', async () => ({
  useSession: (await import('@/test/signed-in')).signedInSession,
}));

const router = vi.hoisted(
  (): { navigate?: NavigateFunction; location?: Location<unknown> } => ({}),
);

// It is inside the router of the application, so the tests can go somewhere from there.
vi.mock('@/stories/OpenPage', async (original) => {
  const { OpenPage } = await original<typeof import('@/stories/OpenPage')>();

  return {
    OpenPage: () => {
      router.navigate = useNavigate();
      router.location = useLocation();

      return <OpenPage />;
    },
  };
});

const WAIT = { timeout: 4000 };

// Longer than what was in the panel stays there.
const PANEL_IS_GONE_MS = 800;

const AGENTS = '/w/acme/team/team_platform/agents';

const JUNO = `${AGENTS}/juno`;

const here = () =>
  `${router.location?.pathname ?? ''}${router.location?.search ?? ''}`;

const goTo = (to: string, state?: unknown) =>
  act(async () => router.navigate?.(to, { state }));

const goBack = () => act(async () => router.navigate?.(-1));

const breadcrumb = () =>
  within(screen.getByRole('navigation', { name: 'Breadcrumb' }));

const linkToTeamChat = () => breadcrumb().queryByRole('link', { name: 'Juno' });

const open = (at: string) => render(<MockApplication at={`${JUNO}${at}`} />);

const lock = () => screen.queryByRole('img', { name: 'Private' });

const privateBox = () =>
  screen.queryByRole('textbox', { name: 'Message Juno privately…' });

const threadBox = () =>
  screen.queryByRole('textbox', { name: 'Reply in the thread' });

/** Whether anything ever said that the chat is private, also only for a moment. */
const everPrivate = () => {
  const seen = { private: false };
  const look = () => {
    seen.private ||= lock() !== null || privateBox() !== null;
  };
  const watch = new MutationObserver(look);
  watch.observe(document.body, { childList: true, subtree: true });

  return () => {
    look();
    watch.disconnect();
    return seen.private;
  };
};

describe('The address of a chat with an agent', () => {
  const server = serveMockApi();
  quietBrowser();

  // The page loads when it is first opened. On a busy machine that takes longer than a test waits.
  beforeAll(async () => {
    await import('@/routes/TeamAgent');
  }, 60_000);

  beforeEach(() => withAgentPages());

  it('leads from the old address of a thread to the thread, and never calls it private', async () => {
    const wasPrivate = everPrivate();
    open('/chats/chat_juno_thread');

    const thread = await screen.findByRole(
      'complementary',
      { name: 'Thread' },
      WAIT,
    );
    await within(thread).findByText('Make the test smaller.', undefined, WAIT);
    await waitFor(() => expect(threadBox()).not.toBeNull());

    expect(openPage()).toBe(JUNO);
    expect(wasPrivate()).toBe(false);
  });

  it('leads from the address of a chat to the team chat where it is that', async () => {
    const wasPrivate = everPrivate();
    open('/chats/chat_juno');

    await screen.findByRole('textbox', { name: 'Message Juno…' }, WAIT);

    expect(openPage()).toBe(JUNO);
    expect(wasPrivate()).toBe(false);
  });

  it('marks a private chat as private', async () => {
    open('/chats/chat_cache');

    await waitFor(() => expect(privateBox()).not.toBeNull(), WAIT);

    expect(lock()).not.toBeNull();
    expect(threadBox()).toBeNull();
    expect(openPage()).toBe(`${JUNO}/chats/chat_cache`);
    expect(
      breadcrumb().getByText('Explain our build cache'),
    ).toBeInTheDocument();
    expect(linkToTeamChat()).toHaveAttribute('href', JUNO);
  });

  it('marks a new chat as private', async () => {
    open('/chats/new');

    await waitFor(() => expect(privateBox()).not.toBeNull(), WAIT);

    expect(lock()).not.toBeNull();
  });

  it('leads from the address of a thread to the private chat where it is that', async () => {
    open('?thread=chat_cache');

    await waitFor(() => expect(privateBox()).not.toBeNull(), WAIT);

    expect(lock()).not.toBeNull();
    expect(threadBox()).toBeNull();
    expect(openPage()).toBe(`${JUNO}/chats/chat_cache`);
  });

  it('opens a thread by its own address', async () => {
    const wasPrivate = everPrivate();
    open('?thread=chat_juno_thread');

    await waitFor(() => expect(threadBox()).not.toBeNull(), WAIT);

    expect(wasPrivate()).toBe(false);
  });

  it('opens the thread of a question from a notice, though it is not in the list', async () => {
    const wasPrivate = everPrivate();
    render(
      <MockApplication
        at={noticeLinkPath(
          SLUG,
          partial<InboxNotice>({
            teamId: PLATFORM_ID,
            link: `agents/juno?thread=${QUESTION_THREAD_ID}`,
          }),
        )}
      />,
    );

    await screen.findByText(/^I passed this on to your team/, undefined, WAIT);
    await waitFor(() => expect(threadBox()).not.toBeNull(), WAIT);
    const listed = await screen.findAllByRole(
      'link',
      { name: /^Which flaky test is next/, hidden: true },
      WAIT,
    );

    expect(listed).not.toHaveLength(0);
    expect(
      screen.queryByRole('link', { name: /^Which region/, hidden: true }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { name: /^Which region/ }),
    ).toBeInTheDocument();
    expect(here()).toBe(`${JUNO}?thread=${QUESTION_THREAD_ID}`);
    expect(wasPrivate()).toBe(false);
  });

  describe.each([
    [
      'a thread by its old address',
      '/chats/chat_juno_thread',
      '?thread=chat_juno_thread',
    ],
    ['the team chat by its own address', '/chats/chat_juno', ''],
    ['the team chat as a thread', '?thread=chat_juno', ''],
    ['a private chat as a thread', '?thread=chat_cache', '/chats/chat_cache'],
    ['the team chat on the page of a thread', '/threads/chat_juno', ''],
    [
      'a private chat on the page of a thread',
      '/threads/chat_cache',
      '/chats/chat_cache',
    ],
  ])('that names %s', (_what, from, to) => {
    const arrive = async (state?: unknown) => {
      render(<MockApplication at={`${AGENTS}/milo`} />);
      await screen.findByRole('textbox', { name: 'Message Milo…' }, WAIT);
      await goTo(`${JUNO}${from}`, state);
      await waitFor(() => expect(here()).toBe(`${JUNO}${to}`), WAIT);
    };

    it('leaves the way back open', async () => {
      await arrive();
      await goBack();
      await act(() => delay(PANEL_IS_GONE_MS));

      expect(here()).toBe(`${AGENTS}/milo`);
    });

    it('keeps what the link brought along', async () => {
      await arrive({ from: 'inbox' });

      expect(router.location?.state).toEqual({ from: 'inbox' });
    });

    it('lets people go on at once', async () => {
      await arrive();
      await goTo(`${JUNO}/chats/new`);
      await act(() => delay(PANEL_IS_GONE_MS));

      expect(here()).toBe(`${JUNO}/chats/new`);
    });
  });

  it('leads nobody away who left before a private chat was there', async () => {
    let arrives = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrives = resolve;
    });
    server.use(
      api.get('/teams/:teamId/chats/:chatId', async ({ params }) => {
        if (params.chatId === 'chat_cache') {
          await arrived;
        }

        return undefined;
      }),
    );
    open('?thread=chat_cache');
    await screen.findByText('Loading chat', undefined, WAIT);
    await screen.findByRole('textbox', { name: 'Message Juno…' }, WAIT);

    await goTo(JUNO);
    arrives();
    await act(() => delay(PANEL_IS_GONE_MS));

    expect(here()).toBe(JUNO);
  });

  it('never names a thread in the header of the page', async () => {
    const titles = new Set<string | null>();
    const watch = new MutationObserver(() => {
      titles.add(
        screen.queryByRole('navigation', { name: 'Breadcrumb' })?.textContent ??
          null,
      );
    });
    watch.observe(document.body, { childList: true, subtree: true });
    open('/chats/chat_juno_thread');

    await waitFor(() => expect(threadBox()).not.toBeNull(), WAIT);
    watch.disconnect();

    expect([...titles].join()).toContain('Juno');
    expect([...titles].join()).not.toContain('Which flaky test is next?');
    expect(linkToTeamChat()).toBeNull();
  });

  describe.each([
    ['/chats/chat_juno_thread'],
    ['/chats/chat_cache'],
    ['?thread=chat_juno_thread'],
    ['?thread=chat_cache'],
    ['/threads/chat_juno_thread'],
    ['/threads/chat_cache'],
  ])('at %s, where nobody knows yet what the chat is', (at) => {
    it.each([
      ['is still loading', 'Loading chat', () => delay('infinite')],
      [
        'could not load',
        'Couldn’t load the chat.',
        () => problem(500, 'The server is down.'),
      ],
      ['is not there', 'Chat not found', () => problem(404, 'Not found')],
    ])(
      'says nothing of who reads it and sends nothing while it %s',
      async (_state, words, answer) => {
        server.use(
          api.get('/teams/:teamId/chats/:chatId', ({ params }) =>
            params.chatId === 'chat_juno' ? undefined : answer(),
          ),
        );
        const wasPrivate = everPrivate();
        open(at);

        await screen.findByText(words, undefined, WAIT);

        expect(wasPrivate()).toBe(false);
        expect(threadBox()).toBeNull();

        expect(linkToTeamChat()?.getAttribute('href')).toBe(
          at.startsWith('/') ? JUNO : undefined,
        );
      },
    );
  });
});
