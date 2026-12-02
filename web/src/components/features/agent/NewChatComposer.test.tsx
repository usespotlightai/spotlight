import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NewChatComposer } from '@/components/features/agent/NewChatComposer';
import type { SharedTrace, TargetStation } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';
import { toast } from '@/lib/toast';
import { inputElement } from '@/test/elements';
import { erase, pressEnter, textOf, write } from '@/test/lexical';

const started = vi.fn<
  (
    input: unknown,
    options: {
      onSuccess: (data?: unknown) => void;
      onError: (error: Error) => void;
    },
  ) => void
>();
const harnesses = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: harnesses() }),
}));
vi.mock('@/hooks/api/useRepositories', () => ({
  useRepositories: () => ({ data: [{ fullName: 'acme/api' }] }),
}));
vi.mock('@/lib/upload-attachment', () => ({
  uploadAttachment: () => Promise.resolve({ id: 'attachment_1' }),
}));
vi.mock('@/hooks/api/useStartChat', () => ({
  useStartChat: () => ({ mutate: started, isPending: false }),
}));

const CLAUDE = {
  id: 'claude-code',
  name: 'Claude Code',
  executable: 'claude-agent-acp',
  models: [],
  defaultModel: '',
  efforts: [],
  discovery: [],
};

const RETRIES = { taskId: 'task_1', title: 'Drain the stuck retry queues' };

const SPEC: TargetStation = {
  lineId: 'line_1',
  lineKey: 'delivery',
  lineName: 'Delivery',
  stationId: 'station_spec',
  stationKey: 'spec',
  stationName: 'Spec',
};

const showing = (
  onStarted = vi.fn(),
  traces: readonly SharedTrace[] = [],
  targetStation: TargetStation | null = null,
  prompt: string | null = null,
) => {
  render(
    <NewChatComposer
      slug="acme"
      teamId="team_1"
      traces={traces}
      defaultTargetStation={targetStation}
      defaultPrompt={prompt}
      onStarted={onStarted}
    />,
  );

  return { onStarted };
};

const box = () => screen.getByRole('textbox', { name: 'Plan with the agent' });

beforeEach(() => {
  localStorage.clear();
  started.mockReset();
  harnesses.mockReturnValue([CLAUDE]);
});

describe('NewChatComposer', () => {
  it('starts a chat with the first harness when none was chosen before', async () => {
    showing();

    await write(box(), 'Plan the retries');
    await pressEnter(box());

    expect(started).toHaveBeenCalledWith(
      {
        teamId: 'team_1',
        harness: 'claude-code',
        model: null,
        effort: null,
        repositories: [],
        body: 'Plan the retries',
        attachments: [],
        traces: [],
      },
      expect.anything(),
    );
  });

  it('asks for repositories while none is chosen, and names the one chosen', async () => {
    showing();

    const repositories = screen.getByRole('button', { name: 'Repositories' });

    expect(repositories).toHaveTextContent('Choose repositories');
    expect(repositories).not.toHaveTextContent('No repositories');

    await userEvent.click(repositories);
    await userEvent.click(
      await screen.findByRole('menuitemcheckbox', { name: 'acme/api' }),
    );

    expect(repositories).toHaveTextContent('acme/api');
  });

  it('opens the chat it started', async () => {
    started.mockImplementation((_input, { onSuccess }) =>
      onSuccess({ id: 'chat_1' }),
    );
    const { onStarted } = showing();

    await write(box(), 'Plan the retries');
    await pressEnter(box());

    expect(onStarted).toHaveBeenCalledWith('chat_1');
    expect(textOf(box())).toBe('');
  });

  it('shares the traces it was handed, and may start with nothing typed', async () => {
    showing(vi.fn(), [RETRIES]);

    expect(
      within(box()).getByText('Drain the stuck retry queues'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(started).toHaveBeenCalledWith(
      expect.objectContaining({ body: '', traces: ['task_1'] }),
      expect.anything(),
    );
  });

  it('lets a handed trace go before starting', async () => {
    showing(vi.fn(), [RETRIES]);

    await erase(box());

    expect(
      within(box()).queryByText('Drain the stuck retry queues'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('puts the station it was handed inline, and may start with nothing typed', async () => {
    showing(vi.fn(), [], SPEC);

    expect(within(box()).getByText('Spec on Delivery')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(started).toHaveBeenCalledWith(
      expect.objectContaining({ body: '', targetStation: 'station_spec' }),
      expect.anything(),
    );
  });

  it('starts with the question it was handed after the station, ready to send', async () => {
    const user = userEvent.setup();
    showing(
      vi.fn(),
      [],
      SPEC,
      'Sent back 31% (was 12%). What should change at this station?',
    );

    expect(box()).toHaveTextContent(
      'Sent back 31% (was 12%). What should change at this station?',
    );

    await user.click(screen.getByRole('button', { name: 'Send' }));

    const asked: unknown = expect.stringContaining(
      'What should change at this station?',
    );
    expect(started).toHaveBeenCalledWith(
      expect.objectContaining({
        body: asked,
        targetStation: 'station_spec',
      }),
      expect.anything(),
    );
  });

  it('starts the setup chat it was handed, reading the repositories handed', async () => {
    const user = userEvent.setup();
    render(
      <NewChatComposer
        slug="acme"
        teamId="team_1"
        traces={[]}
        defaultTargetStation={null}
        defaultPrompt="Set up our configuration as code in acme/infra, under spotlight/."
        defaultRepositories={['acme/api']}
        setup={{ repository: 'acme/infra', folder: 'spotlight' }}
        onStarted={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(started).toHaveBeenCalledWith(
      expect.objectContaining({
        body: 'Set up our configuration as code in acme/infra, under spotlight/.',
        repositories: ['acme/api'],
        setup: { repository: 'acme/infra', folder: 'spotlight' },
      }),
      expect.anything(),
    );
  });

  it('keeps the message after a failed start, with no inline error', async () => {
    started.mockImplementation((_input, { onError }) =>
      onError(new Error('refused')),
    );
    showing();

    await write(box(), 'Plan the retries');
    await pressEnter(box());

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(textOf(box())).toBe('Plan the retries');

    await pressEnter(box());

    expect(started).toHaveBeenCalledTimes(2);
  });

  it('lets the handed station go before starting', async () => {
    showing(vi.fn(), [], SPEC);

    await erase(box());
    await write(box(), 'Plan the retries');
    await pressEnter(box());

    expect(
      within(box()).queryByText('Spec on Delivery'),
    ).not.toBeInTheDocument();
    expect(started.mock.calls[0]?.[0]).not.toHaveProperty('targetStation');
  });

  it('shows which harness it will talk to', () => {
    showing();

    expect(screen.getByRole('button', { name: /^Agent/ })).toHaveTextContent(
      'Claude Code',
    );
  });

  it('takes typing while there is no harness to talk to yet, and holds the send', async () => {
    harnesses.mockReturnValue([]);
    showing();

    expect(box()).toHaveAttribute('contenteditable', 'true');

    await write(box(), 'Plan the retries');
    await pressEnter(box());

    expect(textOf(box())).toBe('Plan the retries');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Send' }),
    ).toHaveAccessibleDescription('No agent is set up for this workspace yet.');
    expect(started).not.toHaveBeenCalled();
  });

  it('says why the send waits while the agents load', () => {
    harnesses.mockReturnValue(undefined);
    showing();

    expect(
      screen.getByRole('button', { name: 'Send' }),
    ).toHaveAccessibleDescription('Loading the agents…');
  });

  it('puts a file it was given inline where the cursor is, and an image above the text', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    showing();

    await write(box(), 'Look at ');
    await userEvent.upload(
      inputElement(document.querySelector('input[type="file"]')),
      [
        new File(['{}'], 'agent.json', { type: 'application/json' }),
        new File(['png'], 'shot.png', { type: 'image/png' }),
      ],
    );

    expect(within(box()).getByText('agent.json')).toBeInTheDocument();
    expect(within(box()).queryByText('shot.png')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Images' })).getByRole('button', {
        name: 'View shot.png',
      }),
    ).toBeInTheDocument();
  });

  it('sends a file with the message, and lets it go when its token is deleted', async () => {
    showing();
    const picker = inputElement(document.querySelector('input[type="file"]'));

    await userEvent.upload(
      picker,
      new File(['{}'], 'agent.json', { type: 'application/json' }),
    );
    await screen.findByRole('button', { name: 'Send' });
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled(),
    );
    await erase(box());

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    await userEvent.upload(
      picker,
      new File(['{}'], 'agent.json', { type: 'application/json' }),
    );
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(started).toHaveBeenCalledWith(
      expect.objectContaining({ body: '', attachments: ['attachment_1'] }),
      expect.anything(),
    );
  });

  describe('draft', () => {
    const OPUS = { id: 'opus', name: 'Opus' };
    const WITH_MODELS = { ...CLAUDE, models: [OPUS], efforts: ['high'] };
    const DRAFTS = 'spotlight.chat-drafts.acme';

    const seed = (record: object) =>
      localStorage.setItem(
        DRAFTS,
        JSON.stringify({
          new: {
            text: '',
            references: [],
            attachments: [],
            savedAt: Date.now(),
            prefill: '',
            ...record,
          },
        }),
      );

    const returning = async (prompt: string | null = null, write_?: string) => {
      showing();
      if (nonEmpty(write_)) {
        await write(box(), write_);
      }
      cleanup();
      showing(vi.fn(), [], null, prompt);
    };

    beforeEach(() => {
      harnesses.mockReturnValue([WITH_MODELS]);
    });

    it('brings back the text, with the cursor at its end, after the composer mounts again', async () => {
      await returning(null, 'Plan the retries');

      expect(textOf(box())).toBe('Plan the retries');

      await write(box(), ' now');

      expect(textOf(box())).toBe('Plan the retries now');
    });

    it('starts with the settings it was left with', async () => {
      seed({
        text: 'Plan it',
        harness: 'claude-code',
        model: 'opus',
        effort: 'high',
        repositories: ['acme/api'],
      });
      showing();

      await pressEnter(box());

      expect(started).toHaveBeenCalledWith(
        expect.objectContaining({
          harness: 'claude-code',
          model: 'opus',
          effort: 'high',
          repositories: ['acme/api'],
        }),
        expect.anything(),
      );
    });

    it('falls back to the defaults for settings that are no longer offered', async () => {
      seed({
        text: 'Plan it',
        harness: 'gone',
        model: 'retired',
        effort: 'extreme',
        repositories: ['acme/removed'],
      });
      showing();

      await pressEnter(box());

      expect(started).toHaveBeenCalledWith(
        expect.objectContaining({
          harness: 'claude-code',
          model: null,
          effort: null,
          repositories: [],
        }),
        expect.anything(),
      );
    });

    it('brings back a file and an image that were attached', async () => {
      URL.createObjectURL = vi.fn(() => 'blob:preview');
      showing();
      await userEvent.upload(
        inputElement(document.querySelector('input[type="file"]')),
        [
          new File(['{}'], 'agent.json', { type: 'application/json' }),
          new File(['png'], 'shot.png', { type: 'image/png' }),
        ],
      );
      await vi.waitFor(() =>
        expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled(),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      cleanup();
      showing();

      expect(within(box()).getByText('agent.json')).toBeInTheDocument();
      expect(
        within(screen.getByRole('list', { name: 'Images' }))
          .getByRole('button', { name: 'View shot.png' })
          .querySelector('img'),
      ).toHaveAttribute('src', '/api/workspaces/acme/attachments/attachment_1');

      await userEvent.click(screen.getByRole('button', { name: 'Send' }));

      expect(started).toHaveBeenCalledWith(
        expect.objectContaining({
          attachments: ['attachment_1', 'attachment_1'],
        }),
        expect.anything(),
      );
    });

    it('removes an attachment that is older than an upload lives, with a notice', async () => {
      const add = vi.spyOn(toast, 'add');
      seed({
        text: 'Plan it',
        references: [{ kind: 'file', key: 'k1', name: 'agent.json' }],
        attachments: [
          {
            key: 'k1',
            id: 'att_1',
            name: 'agent.json',
            size: 2,
            image: false,
            uploadedAt: Date.now() - 21 * 60 * 60 * 1000,
          },
        ],
      });
      showing();

      expect(textOf(box())).toBe('Plan it');
      expect(within(box()).queryByText('agent.json')).not.toBeInTheDocument();
      expect(add).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'agent.json' }),
      );

      await pressEnter(box());

      expect(started).toHaveBeenCalledWith(
        expect.objectContaining({ attachments: [] }),
        expect.anything(),
      );
    });

    it('shows an empty box after a send, and keeps the settings', async () => {
      started.mockImplementation((_input, { onSuccess }) =>
        onSuccess({ id: 'chat_1' }),
      );
      seed({ text: 'Plan it', model: 'opus' });
      showing();

      await pressEnter(box());
      cleanup();
      showing();

      expect(textOf(box())).toBe('');
      expect(screen.getByRole('button', { name: /^Agent/ })).toHaveTextContent(
        'Opus',
      );
    });

    it('keeps the text after a send that fails', async () => {
      started.mockImplementation((_input, { onError }) =>
        onError(new Error('refused')),
      );
      await returning(null, 'Plan the retries');
      await pressEnter(box());
      cleanup();
      showing();

      expect(textOf(box())).toBe('Plan the retries');
    });

    it('replaces an older draft with a prefill that is new', async () => {
      await returning('Why was it sent back?', 'Old words');

      expect(textOf(box())).toBe('Why was it sent back?');
    });

    it('keeps the edited draft where the same prefill comes again', async () => {
      showing(vi.fn(), [], null, 'Why was it sent back?');
      await write(box(), ' Edited');
      cleanup();
      showing(vi.fn(), [], null, 'Why was it sent back?');

      expect(textOf(box())).toBe('Why was it sent back? Edited');
    });
  });
});
