import { Injectable } from '@nestjs/common';
import { isDatabaseOutage } from '@platform/persistence/drizzle/violations';
import type { OutagesPort } from '@shared-kernel/application/ports/outages.port';

@Injectable()
export class DrizzleOutages implements OutagesPort {
  isOutage(error: unknown): boolean {
    return isDatabaseOutage(error);
  }
}
