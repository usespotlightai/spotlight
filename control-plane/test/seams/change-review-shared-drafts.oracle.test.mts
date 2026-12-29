// How stacks of one change share a draft, when people open several of them while a session still drafts one.
//
//   one is opened while another is drafted    // → it waits, and takes the layers
//   the session it waits for fails    // → it is drafted itself, before the other tries again
//   the session it waits for goes on for more than half an hour    // → it is drafted itself, if it never was
//   its own draft failed while that session goes on    // → it waits for that session, for up to a day
//   two are opened at the same moment    // → one of them is drafted
//   a layer fails, and the drafted one is mended    // → the others wait for the mended layers, just as long
import { oracleProperty } from '@tanstack/oracles';

import { judgedOver, LISTED } from './shared-draft-laws.mjs';

oracleProperty({
  id: 'change-review-shared-drafts',
  law: {
    statement:
      'Stacks of one change that people open share a draft: one asks for no session while another has layers, or while a session drafts or mends another. A stack that was never drafted waits for such a session for half an hour, and one whose draft failed for up to a day, for each session. When a draft fails, a stack after fewer tries goes first. So one good draft is enough for all of them. In these histories there are never more drafts than with stacks that never let another be drafted first, but for one more for each stack that someone opens while the good draft is still being made, and only when a session goes on for more than half an hour. Whenever a stack would have had layers, one has them. A stack ends without the layers it would have had only after four sessions of its own that gave nothing, or one that was silent for a day, as long as no server is lost, and none waits for ever. A stack asks for its session a look after the sessions it waited for, and one look more.',
    authority:
      'The rule of the team: a person opening the page while the agent works must not pay for a second draft of the same change, and a silent session must not hold up a stack that was never drafted for longer than half an hour. What happened before is the same code with stacks that never step back.',
    limits:
      'Two or three stacks of one change in one task, and up to five in two histories, opened in any order within two hours, of which none is mended. Sessions draft or fail after 5 to 120 minutes, the same whichever stack they are asked for. One server takes up all that is due before any of it is decided, once a minute, with the lock of the task. Lost servers and sessions that are silent for a day are in change-review-stack-drafting, that a stack waits for a day at most for each session is in the spec of held-stacks, and the lock itself is in the database tests.',
  },
  owns: [
    'src/contexts/change-review/application/services/generate-change-stack.service.ts#GenerateChangeStack.letTwinGoFirst',
    'src/contexts/change-review/domain/services/held-stacks.ts#awaitsTwin',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.stepBack',
  ],
  ...judgedOver(LISTED),
});
