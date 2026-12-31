import type { INestApplication } from '@nestjs/common';

import { served, TEST_USER_HEADER } from './app';
import { bodyOf } from './body';

export const agentOn = async (
  app: INestApplication,
  teamId: string,
  person: string,
  name = 'Juno',
): Promise<string> =>
  bodyOf<{ readonly id: string }>(
    await served(app)
      .post(`/api/teams/${teamId}/agents`)
      .set(TEST_USER_HEADER, person)
      .send({ name })
      .expect(201),
  ).id;
