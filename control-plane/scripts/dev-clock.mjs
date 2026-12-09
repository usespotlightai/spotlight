// oxlint-disable no-console -- a command-line tool reports on the terminal
// Moves the dev clock (SPOTLIGHT_DEV_CLOCK) forward: npm run dev-clock -- 8d | status | reset
import { argv, env, exit } from 'node:process';

const [, , what = 'status'] = argv;
const base = env.SPOTLIGHT_URL ?? 'http://localhost:3000';
const token = env.SPOTLIGHT_ADMIN_TOKEN;

if (typeof token !== 'string' || token === '') {
  console.error(
    'Set SPOTLIGHT_ADMIN_TOKEN to the admin token of the control plane.',
  );
  exit(1);
}

const method = what === 'status' ? 'GET' : what === 'reset' ? 'DELETE' : 'POST';
const answer = await fetch(`${base}/api/admin/dev/clock`, {
  method,
  headers: {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  },
  ...(method === 'POST' ? { body: JSON.stringify({ advance: what }) } : {}),
});

console.log(answer.status, await answer.text());
exit(answer.ok ? 0 : 1);
