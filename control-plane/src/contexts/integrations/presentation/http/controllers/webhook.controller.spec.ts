import { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import { DeliveryUnreadableError } from '@integrations/application/errors/delivery-unreadable.error';
import { WebhookController } from '@integrations/presentation/http/controllers/webhook.controller';
import { BadRequestException } from '@nestjs/common';
import type { CommandBus } from '@nestjs/cqrs';
import { UnreadJson } from '@platform/http/unread-json';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const answering = (receipt: DeliveryReceipt) => {
  const execute = vi.fn(async (_command: unknown) => receipt);
  const response = { status: vi.fn(() => response), send: vi.fn() };
  const controller = new WebhookController(partial<CommandBus>({ execute }));
  const rawBody = Buffer.from('{not json');

  return {
    execute,
    answered: controller.delivered(
      'github',
      { headers: {}, rawBody, body: new UnreadJson(rawBody, 'utf-8') },
      response,
    ),
  };
};

describe('WebhookController', () => {
  it('says in the words of a delivery that its body cannot be read', async () => {
    const { execute, answered } = answering({ kind: 'accepted' });
    await answered;
    const command = execute.mock.calls[0]?.[0];

    if (!(command instanceof AcceptDeliveryCommand)) {
      throw new Error('Took no delivery');
    }

    expect(() => command.delivery.read()).toThrow(DeliveryUnreadableError);
  });

  it('answers 400 with the reason where the sender may know it', async () => {
    await expect(
      answering({ kind: 'unreadable', reason: 'No JSON' }).answered,
    ).rejects.toThrow(new BadRequestException('No JSON'));
  });
});
