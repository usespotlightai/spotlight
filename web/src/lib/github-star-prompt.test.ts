import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { starPrompt } from '@/lib/github-star-prompt';

type Shown = {
  title?: string;
  type?: string;
  onClose?: () => void;
  actionProps?: { children?: string; onClick?: () => void; disabled?: boolean };
};

const added = vi.fn<(shown: Shown) => string>(() => 'toast_1');
const updated = vi.fn<(id: string, shown: Shown) => void>();
const closed = vi.fn<(id: string) => void>();
type StarAnswer = { data?: { star: string } };

const readSpotlightStar = vi.fn<() => Promise<StarAnswer>>();
const starSpotlight = vi.fn<() => Promise<StarAnswer>>();

vi.mock('@/lib/toast', () => ({
  toast: {
    add: (shown: Shown) => added(shown),
    update: (id: string, shown: Shown) => updated(id, shown),
    close: (id: string) => closed(id),
  },
}));

const confetti = vi.fn<() => Promise<void>>(async () => undefined);

const cleared = vi.fn<() => void>();

vi.mock('canvas-confetti', () => ({
  default: Object.assign(() => confetti(), { reset: () => cleared() }),
}));

vi.mock('@/lib/api', () => ({
  readSpotlightStar: () => readSpotlightStar(),
  starSpotlight: () => starSpotlight(),
}));

const IDLE_MS = 30_000;

const sendMessages = async (count: number) => {
  const prompt = starPrompt();
  const sends: Promise<void>[] = [];
  for (let each = 0; each < count; each += 1) {
    sends.push(prompt.countSentMessage());
  }
  await vi.advanceTimersByTimeAsync(0);
  return { prompt, sends };
};

const clickIsActive = (isActive: boolean) => {
  Object.defineProperty(navigator, 'userActivation', {
    value: { isActive },
    configurable: true,
  });
};

const asked = (): Shown => {
  const [shown] = added.mock.calls.at(-1) ?? [];
  if (!shown) {
    throw new Error('no toast was shown');
  }
  return shown;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  readSpotlightStar.mockResolvedValue({ data: { star: 'not-starred' } });
  starSpotlight.mockResolvedValue({ data: { star: 'starred' } });
  clickIsActive(true);
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  added.mockClear();
  updated.mockClear();
  closed.mockClear();
  confetti.mockClear();
  cleared.mockClear();
  readSpotlightStar.mockReset();
  starSpotlight.mockReset();
});

describe('starPrompt', () => {
  it('asks nothing for the first five messages', async () => {
    await sendMessages(5);
    await vi.advanceTimersByTimeAsync(IDLE_MS);

    expect(readSpotlightStar).not.toHaveBeenCalled();
    expect(added).not.toHaveBeenCalled();
  });

  it('asks for a star after the sixth message, once the person is idle', async () => {
    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(added).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(asked()).toMatchObject({
      title: 'Enjoying Spotlight?',
      actionProps: { children: 'Star on GitHub' },
    });
  });

  it('waits again while the person keeps working', async () => {
    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1_000);
    window.dispatchEvent(new KeyboardEvent('keydown'));
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1_000);

    expect(added).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(added).toHaveBeenCalledOnce();
  });

  it('asks nothing where the person already stars Spotlight, and never again', async () => {
    readSpotlightStar.mockResolvedValue({ data: { star: 'starred' } });

    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    await sendMessages(10);
    await vi.advanceTimersByTimeAsync(IDLE_MS);

    expect(added).not.toHaveBeenCalled();
    expect(readSpotlightStar).toHaveBeenCalledOnce();
  });

  it('asks where GitHub cannot say', async () => {
    readSpotlightStar.mockResolvedValue({ data: { star: 'unknown' } });

    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);

    expect(added).toHaveBeenCalledOnce();
  });

  it('asks once per session', async () => {
    const { prompt } = await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    void prompt.countSentMessage();
    await vi.advanceTimersByTimeAsync(IDLE_MS);

    expect(added).toHaveBeenCalledOnce();
  });

  it('stars in place and thanks the person', async () => {
    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    asked().actionProps?.onClick?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(starSpotlight).toHaveBeenCalledOnce();
    expect(closed).not.toHaveBeenCalled();
    expect(added).toHaveBeenCalledOnce();
    expect(updated).toHaveBeenLastCalledWith('toast_1', {
      title: 'Thanks for the star!',
      actionProps: { children: 'Star on GitHub', disabled: true },
      timeout: 5_000,
    });
    expect(confetti).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(cleared).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(cleared).toHaveBeenCalledOnce();
  });

  it('opens GitHub where Spotlight cannot star for the person', async () => {
    starSpotlight.mockResolvedValue({ data: { star: 'unknown' } });
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);

    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    asked().actionProps?.onClick?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(opened).toHaveBeenCalledWith(
      'https://github.com/usespotlightai/spotlight',
      '_blank',
      'noopener',
    );
    expect(closed).toHaveBeenCalledWith('toast_1');
    expect(confetti).not.toHaveBeenCalled();
  });

  it('opens GitHub where the browser cannot tell whether the click is recent', async () => {
    starSpotlight.mockResolvedValue({ data: { star: 'unknown' } });
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    Reflect.deleteProperty(navigator, 'userActivation');

    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    asked().actionProps?.onClick?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(opened).toHaveBeenCalledOnce();
  });

  it('offers a link to GitHub where the click no longer opens a tab', async () => {
    starSpotlight.mockResolvedValue({ data: { star: 'unknown' } });
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);

    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    clickIsActive(false);
    asked().actionProps?.onClick?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(opened).not.toHaveBeenCalled();
    const [, shown] = updated.mock.calls.at(-1) ?? [];
    expect(shown?.actionProps).toMatchObject({
      children: 'Star on GitHub',
    });
    expect(shown?.actionProps?.disabled).toBeUndefined();
    shown?.actionProps?.onClick?.();
    expect(opened).toHaveBeenCalledOnce();
  });

  it('never asks again after the person closes the prompt', async () => {
    await sendMessages(6);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    asked().onClose?.();

    await sendMessages(10);
    await vi.advanceTimersByTimeAsync(IDLE_MS);

    expect(added).toHaveBeenCalledOnce();
  });
});
