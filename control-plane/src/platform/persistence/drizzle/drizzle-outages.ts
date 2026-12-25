import { Injectable } from '@nestjs/common';
import {
  causedBy,
  isDatabaseOutage,
} from '@platform/persistence/drizzle/violations';
import { OutageError } from '@shared-kernel/application/errors/outage.error';
import type { OutagesPort } from '@shared-kernel/application/ports/outages.port';

@Injectable()
export class DrizzleOutages implements OutagesPort {
  isOutage(error: unknown): boolean {
    return isDatabaseOutage(error) || causedBy(error, OutageError);
  }
}
