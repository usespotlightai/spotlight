import { rereadingChatOnConflict } from '@work/application/services/rereading-chat-on-conflict';
import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';
import { describe, expect, it, vi } from 'vitest';

describe('rereadingChatOnConflict', () => {
  it('does it again when the chat changed meanwhile', async () => {
    const work = vi
      .fn(async () => 'decided')
      .mockRejectedValueOnce(new ChatVersionConflictError('chat_1'));

    await expect(rereadingChatOnConflict(work)).resolves.toBe('decided');
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('gives up when the chat keeps changing', async () => {
    const work = vi.fn(async () => {
      throw new ChatVersionConflictError('chat_1');
    });

    await expect(rereadingChatOnConflict(work)).rejects.toThrow(
      ChatVersionConflictError,
    );
    expect(work).toHaveBeenCalledTimes(5);
  });

  it('does not repeat what fails for another reason', async () => {
    const work = vi.fn(async () => {
      throw new Error('gone');
    });

    await expect(rereadingChatOnConflict(work)).rejects.toThrow('gone');
    expect(work).toHaveBeenCalledOnce();
  });
});
