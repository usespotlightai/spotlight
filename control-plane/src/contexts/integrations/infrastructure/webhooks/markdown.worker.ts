import { workerData } from 'node:worker_threads';

import { markdownFromHtml } from '@integrations/infrastructure/webhooks/github.markdown';
import { answerParent } from '@platform/threads/in-thread';
import { z } from 'zod';

answerParent(() => markdownFromHtml(z.string().parse(workerData)));
