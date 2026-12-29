import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type AccessQuestion,
  EndAccessDialog,
} from '@/components/features/members/EndAccessDialog';
import { workspaceToken } from '@/mocks/world/settings';

type Sent = { readonly signal?: AbortSignal };

const suspended = vi.fn<(sent: Sent) => Promise<unknown>>();
const deleted = vi.fn<(sent: Sent) => Promise<unknown>>();
const tokens = vi.fn<(sent: Sent) => Promise<unknown>>();
const trusts = vi.fn<(sent: Sent) => Promise<unknown>>();
const invites = vi.fn<(sent: Sent) => Promise<unknown>>();

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  suspendMember: (sent: Sent) => suspended(sent),
  deleteWorkspaceToken: (sent: Sent) => deleted(sent),
  listWorkspaceTokens: (sent: Sent) => tokens(sent),
  listWorkspaceInvites: (sent: Sent) => invites(sent),
  listWorkspaceOidcTrusts: (sent: Sent) => trusts(sent),
}));

const TERRAFORM = workspaceToken('terraform', { issuedBy: 'user_3' });

const givenUp = ({ signal }: Sent): Promise<unknown> =>
  new Promise((resolve) => {
    signal?.addEventListener('abort', () => resolve(signal.reason));
  });

const neverAnswering = async (sent: Sent) => {
  throw await givenUp(sent);
};

// Without throwOnError the client hands the error back.
const neverAnsweringWithError = async (sent: Sent) => ({
  error: await givenUp(sent),
});

const QUESTION: AccessQuestion = {
  member: { id: 'user_3', name: 'Maya Chen' },
  change: 'suspend',
};

function Asking() {
  const [question, setQuestion] = useState<AccessQuestion | null>(QUESTION);

  return (
    <EndAccessDialog
      slug="acme"
      workspaceId="ws_1"
      question={question}
      onClose={() => setQuestion(null)}
    />
  );
}

const asking = async (client = new QueryClient()) => {
  render(
    <QueryClientProvider client={client}>
      <Asking />
    </QueryClientProvider>,
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Suspend and revoke 1 token' }),
  );
};

const isClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

describe('EndAccessDialog while an answer does not come', () => {
  beforeEach(() => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const giving = new AbortController();
      setTimeout(
        () =>
          giving.abort(new DOMException('signal timed out', 'TimeoutError')),
        50,
      );
      return giving.signal;
    });
    suspended.mockReset().mockResolvedValue({});
    deleted.mockReset().mockResolvedValue({});
    tokens.mockReset().mockResolvedValue({ data: { items: [TERRAFORM] } });
    trusts.mockReset().mockResolvedValue({ data: [] });
    invites.mockReset().mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says the token still works when its revocation is not answered, and can be closed', async () => {
    deleted.mockImplementation(neverAnswering);
    await asking();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Maya Chen is suspended, but terraform still works. Try again.',
    );
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Close' })[0] ?? document.body,
    );
    await isClosed();
  });

  it('closes when all is done, though the list of members is not answered', async () => {
    const client = new QueryClient();
    const invalidated = vi
      .spyOn(client, 'invalidateQueries')
      .mockImplementation(() => new Promise<never>(() => undefined));
    deleted.mockImplementation(async () => {
      tokens.mockResolvedValue({ data: { items: [] } });
      return {};
    });
    await asking(client);

    await isClosed();
    expect(invalidated).toHaveBeenCalled();
  });

  it('says the change may or may not have happened when it is not answered, and tries it again', async () => {
    suspended.mockImplementationOnce(neverAnsweringWithError);
    deleted.mockImplementation(async () => {
      tokens.mockResolvedValue({ data: { items: [] } });
      return {};
    });
    await asking();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t confirm whether Maya Chen was suspended. Check their status before trying again.',
    );
    expect(deleted).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Suspend and revoke 1 token' }),
    );

    await isClosed();
    expect(suspended).toHaveBeenCalledTimes(2);
  });

  it('says only that the tokens could not be checked when reading them again is not answered', async () => {
    deleted.mockImplementation(async () => {
      tokens.mockImplementation(neverAnswering);
      return {};
    });
    await asking();

    const message = await screen.findByRole('alert');
    expect(message).toHaveTextContent('Couldn’t check tokens.');
    expect(message).toHaveFocus();
    expect(screen.getAllByText(/Maya Chen is suspended/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
  });
});
