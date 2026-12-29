import type { PipeTransform } from '@nestjs/common';
import { isDeeperThan, MOST_RECEIVED_LEVELS } from '@platform/json/json-depth';
import { JsonTooDeepError } from '@platform/persistence/json-too-deep.error';
import { JsonTooLargeError } from '@platform/persistence/json-too-large.error';
import { MOST_RECEIVED_BYTES } from '@platform/persistence/received-json';

/** For a body of any shape that is stored: refuses one that is too large or too deep for it, before anything is done with it. */
export class ReceivedJsonPipe implements PipeTransform<unknown, unknown> {
  transform(value: unknown): unknown {
    if (isDeeperThan(value, MOST_RECEIVED_LEVELS)) {
      throw new JsonTooDeepError('The input', MOST_RECEIVED_LEVELS);
    }

    if (
      value !== undefined &&
      Buffer.byteLength(JSON.stringify(value)) > MOST_RECEIVED_BYTES
    ) {
      throw new JsonTooLargeError('The input', MOST_RECEIVED_BYTES);
    }

    return value;
  }
}
