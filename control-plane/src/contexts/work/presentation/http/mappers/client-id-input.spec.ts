import { BadRequestException } from '@nestjs/common';
import { clientIdInput } from '@work/presentation/http/mappers/client-id-input';
import { describe, expect, it } from 'vitest';

const ID = 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13';

describe('clientIdInput', () => {
  it('takes a UUID, and no id at all', () => {
    expect(clientIdInput(ID)).toBe(ID);
    expect(clientIdInput(undefined)).toBeNull();
  });

  it.each([null, 7, '', 'task_1', ID.toUpperCase(), `${ID}/..`])(
    'refuses %j',
    (value) => {
      expect(() => clientIdInput(value)).toThrow(BadRequestException);
    },
  );
});
