import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useStartServer } from '@/hooks/api/useStartServer';
import { taskServerKeys } from '@/hooks/api/useTaskServers';
import type { ServerStartResponseDto, TaskServerResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

const STARTING_CHECK_MS = 2_000;

const OPENING_CHECK_MS = 3_000;

const START_LIMIT_MS = 300_000;

type Phase = 'idle' | 'opening' | 'starting';

type StartingServer = {
  readonly stopped: boolean;
  readonly opening: boolean;
  readonly starting: boolean;
  readonly startAgain: () => void;
};

const phaseAfter = (outcome: ServerStartResponseDto['outcome']): Phase =>
  outcome === 'opening'
    ? 'opening'
    : outcome === 'started'
      ? 'starting'
      : 'idle';

export function useStartingServer(
  taskId: string,
  server: TaskServerResponseDto,
): StartingServer {
  const queryClient = useQueryClient();
  const start = useStartServer();
  const [phase, setPhase] = useState<Phase>('idle');
  const stopped = server.state === 'stopped';
  if (phase !== 'idle' && !stopped) {
    setPhase('idle');
  }
  const { mutate } = start;
  const asking = useRef(false);
  const deadline = useRef(0);
  const left = () => Math.max(0, deadline.current - Date.now());

  const ask = useCallback(() => {
    if (asking.current) {
      return;
    }

    asking.current = true;
    mutate(
      { taskId, port: server.port },
      {
        onSuccess: (outcome) => setPhase(phaseAfter(outcome)),
        onError: (error) => {
          setPhase('idle');
          toast.add({
            type: 'error',
            title: t('common.useStartingServer.sorryPortPortCouldNot', {
              port: server.port,
            }),
            description: messageOf(error),
          });
        },
        onSettled: () => {
          asking.current = false;
        },
      },
    );
  }, [mutate, taskId, server.port]);

  useEffect(() => {
    if (phase !== 'opening' || !stopped) {
      return;
    }

    const polling = setInterval(ask, OPENING_CHECK_MS);
    const giving = setTimeout(() => {
      setPhase('idle');
      toast.add({
        type: 'error',
        title: t('common.useStartingServer.theSandboxForPortPort', {
          port: server.port,
        }),
        description: t('common.useStartingServer.theTasksSandboxDidNot'),
      });
    }, left());

    return () => {
      clearInterval(polling);
      clearTimeout(giving);
    };
  }, [phase, stopped, ask, server.port]);

  useEffect(() => {
    if (phase !== 'starting' || !stopped) {
      return;
    }

    const checking = setInterval(() => {
      void queryClient.invalidateQueries({
        queryKey: taskServerKeys.forTask(taskId),
      });
    }, STARTING_CHECK_MS);
    const giving = setTimeout(() => {
      setPhase('idle');
      toast.add({
        type: 'error',
        title: t('common.useStartingServer.portPortDidNotOpen', {
          port: server.port,
        }),
        description: t('common.useStartingServer.theServerStartedButStopped', {
          log: `/tmp/spotlight-server-${server.port}.log`,
        }),
      });
    }, left());

    return () => {
      clearInterval(checking);
      clearTimeout(giving);
    };
  }, [phase, stopped, queryClient, taskId, server.port]);

  return {
    stopped,
    opening: stopped && phase === 'opening',
    starting: stopped && (start.isPending || phase !== 'idle'),
    startAgain: () => {
      deadline.current = Date.now() + START_LIMIT_MS;
      ask();
    },
  };
}
