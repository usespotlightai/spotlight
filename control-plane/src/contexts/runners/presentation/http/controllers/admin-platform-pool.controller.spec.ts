import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { CommandBus } from '@nestjs/cqrs';
import { SetPlatformPoolCommand } from '@runners/application/commands/platform-pool.commands';
import type { PlatformPoolChangeDto } from '@runners/application/dto/platform-pool.dto';
import { AdminPlatformPoolController } from '@runners/presentation/http/controllers/admin-platform-pool.controller';
import type { SetWorkspacePlatformPoolRequestDto } from '@runners/presentation/http/dto/platform-pool.request.dto';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const NONE = {
  allowsSecrets: false,
  allowsReviewWork: false,
  maxRuns: null,
} as const;

const bodyWith = (
  field: string,
  value: unknown,
): SetWorkspacePlatformPoolRequestDto => {
  const body: SetWorkspacePlatformPoolRequestDto = {};
  Reflect.set(body, field, value);

  return body;
};

const answering = (answer: PlatformPoolChangeDto | null) => {
  const sent: unknown[] = [];
  const controller = new AdminPlatformPoolController(
    partial<CommandBus>({
      execute: async (command: unknown) => {
        sent.push(command);
        return answer;
      },
    }),
  );

  return { controller, sent };
};

describe('AdminPlatformPoolController', () => {
  it('disables the platform pool, and says how it stands', async () => {
    const { controller, sent } = answering({ outcome: 'disabled', ...NONE });

    await expect(
      controller.setPlatformPool('ws_1', { enabled: false }),
    ).resolves.toEqual({
      enabled: false,
      allowsSecrets: false,
      allowsReviewWork: false,
      maxRuns: null,
    });
    expect(sent).toEqual([
      new SetPlatformPoolCommand('ws_1', { enabled: false }),
    ]);
  });

  it('sends one command for a body that enables the pool and allows it work, with only the fields it gives', async () => {
    const { controller, sent } = answering({
      outcome: 'enabled',
      allowsSecrets: false,
      allowsReviewWork: true,
      maxRuns: null,
    });

    await expect(
      controller.setPlatformPool('ws_1', {
        enabled: true,
        allowsReviewWork: true,
      }),
    ).resolves.toEqual({
      enabled: true,
      allowsSecrets: false,
      allowsReviewWork: true,
      maxRuns: null,
    });
    expect(sent).toEqual([
      new SetPlatformPoolCommand('ws_1', {
        enabled: true,
        allowsReviewWork: true,
      }),
    ]);
  });

  it('sets the run limit, and removes it with null', async () => {
    const { controller, sent } = answering({
      outcome: 'enabled',
      ...NONE,
      maxRuns: 5,
    });

    await expect(
      controller.setPlatformPool('ws_1', { maxRuns: 5 }),
    ).resolves.toMatchObject({ enabled: true, maxRuns: 5 });
    await controller.setPlatformPool('ws_1', { maxRuns: null });
    expect(sent).toEqual([
      new SetPlatformPoolCommand('ws_1', { maxRuns: 5 }),
      new SetPlatformPoolCommand('ws_1', { maxRuns: null }),
    ]);
  });

  it('refuses a body that sets no field to a value it takes, sending nothing', async () => {
    const { controller, sent } = answering({ outcome: 'enabled', ...NONE });

    await expect(
      controller.setPlatformPool('ws_1', bodyWith('enabled', 'yes')),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.setPlatformPool('ws_1', undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.setPlatformPool('ws_1', bodyWith('allowsSecrets', 1)),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.setPlatformPool('ws_1', bodyWith('maxRuns', '5')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(sent).toEqual([]);
  });

  it('finds no workspace that names none', async () => {
    await expect(
      answering(null).controller.setPlatformPool('ws_1', { enabled: true }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('says that the workspace has no platform pool and the deployment adds none, or that the workspace has its own pool with its key', async () => {
    await expect(
      answering({ outcome: 'unset' }).controller.setPlatformPool('ws_1', {
        enabled: true,
      }),
    ).rejects.toThrow(
      new ConflictException(
        'Sorry, this workspace has no platform pool, and this deployment adds none. Set SPOTLIGHT_PLATFORM_POOL_URL and SPOTLIGHT_PLATFORM_POOL_SECRET to add one.',
      ),
    );
    await expect(
      answering({ outcome: 'key-taken' }).controller.setPlatformPool('ws_1', {
        enabled: false,
      }),
    ).rejects.toThrow(/its own runner pool with the key spotlight/);
  });
});
