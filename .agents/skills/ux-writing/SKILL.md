---
name: ux-writing
description: Write or review user-facing Spotlight copy for the web and desktop apps, CLI, notifications, emails, server errors and API documentation. Use when adding, changing or reviewing interface text, including English locale strings and messages generated outside the catalog.
---

# Spotlight UX writing guide

Write for a developer scanning a busy screen. Help them see what happened, whether they need to act, and what their next action will do. Give them only the parts they need in that moment.

## Working in this repository

- Trace the message to its source. For web copy, start in `web/src/locales/en/`. For server messages, check `control-plane/src/` and how the client presents the response. Desktop and CLI copy also live in `desktop/src/` and `data-plane/`.
- Check the actual state, permissions and available actions before suggesting a next step. Keep placeholders, status codes, command names and machine-readable identifiers intact.
- Update affected fixtures, story assertions and tests. When API descriptions change, edit the source and run `npm run openapi:generate` from `control-plane/`.
- Verify the relevant success, failure and retry states. For UI changes, follow the repository’s Storybook guidance in `AGENTS.md`.

## Voice

- Sound like a calm teammate. Use everyday English and familiar technical terms. “Your team’s lines” reads more naturally than “the lines of your team.”
- Address the reader as “you.” Name the actor when it matters. “Only workspace admins can invite members” explains who has permission.
- Use contractions naturally. Skip routine apologies, filler, blame, and jokes about failure. Save warmth for moments like welcoming someone to a workspace.
- Lead with the outcome or restriction. Explain the mechanism afterward if it changes a decision or helps someone troubleshoot.
- Be precise about uncertainty. If a request timed out, the change may have succeeded. Tell people how to check before suggesting a retry.

## Vocabulary

Use the same term for the same thing across navigation, buttons, messages, and accessible names.

- A **task** is the work. A **line** defines its workflow. A **station** is a step on that line. A **run** is an execution. Say which one an action affects, especially when stopping or restarting work.
- Use **runner**, **host**, **pool**, and **image** when the distinction matters. Keep the specific resource and cause in diagnostics. Never imply that waiting will fix a configuration problem.
- Use **sign in** and **sign out** for account access. Match the exact name of a destination, such as **Inbox** or **Secrets**.
- Prefer **repository** in prose. Preserve product names, commands, identifiers, and technical values exactly.

## Patterns by surface

| Surface | Rule | Example |
| --- | --- | --- |
| Button or menu item | Start with a verb. Name the object if the context is ambiguous. | Retry run |
| Link | Name the destination or the action it opens. Mention an external service when leaving Spotlight matters. | Delete memory on GitHub |
| Confirmation | Ask about the action. Explain its scope and consequences. Repeat the action on the button. | Stop this run? · Stop run · Cancel |
| Status | Use a short state. If someone must act, say who. | Waiting for approval |
| Progress | Describe work in progress. Reserve success language for confirmed results. | Creating task… → Task created |
| Empty state | Distinguish an empty collection from a filtered result. Offer a useful next step when one exists. | No runs match these filters. · Clear filters |
| Error | Say what failed. Add a known reason or a recovery action when useful. | Couldn’t load runs. · Try again |
| Permission | Name the restriction and who can act. | Only team members can send messages here. |
| Tooltip | Add information the label leaves out. Keep essential consequences visible before the action. | Sending a message puts this task on hold and assigns it to you. |
| Accessible name | Include the visible label. Add context for repeated controls and name the action of icon buttons. | Retry run 42 |

In these examples, a middle dot separates pieces of UI. An arrow shows a change of state.

## Examples in context

**A task moved to another station.** Replace “Messages here reach no one” with “This task moved to {{name}}.” Pair it with **Message {{name}}** when that action is available. If the composer remains visible but disabled, explain that replies are closed here.

**A run needs a decision.** Replace “Its run waits for a decision on an approval, which a message cannot give” with “This run needs approval. Open your inbox to approve or dismiss the request.” Only offer those actions to an eligible approver.

**A role update timed out.** Replace “Sorry, no answer came, so the role may or may not have changed” with “Couldn’t confirm the role change. Check the current role before trying again.”

## Style and localization

- Use sentence case. Omit periods on labels, headings, and short statuses. Punctuate complete sentences in body copy. Use an ellipsis (…) for ongoing work.
- Write complete messages in the locale catalog. Give translators control over word order. Avoid stitching translated fragments together or passing a translated noun phrase into a generic sentence.
- Keep placeholders, rich text tags, and plural forms intact when editing. Use i18next plural rules with count. Check zero, one, and multiple items, long names, and missing optional values.
- Read the rendered message alongside its heading, icon, and controls. Remove repetition. Check how it sounds aloud and whether it fits on a narrow screen.
- Verify the behavior behind each label. Preserve permission boundaries, side effects, timing, uncertainty, and recovery steps. If a shorter version loses a detail someone needs, keep the detail.

## Beyond the app

- **CLI and API help** — Start command summaries with a verb. Show the exact flag, field or command needed. Say when a command can delete data, what it waits for and how to check the outcome.
- **Configuration errors** — Identify the setting and the constraint. Give a valid example where it helps. Distinguish changes Spotlight can apply from edits the reader must make in the source file.
- **Email and push** — Lead with the event and the task or workspace it affects. Make the subject useful on its own. Put deadlines and who can act in the body. Keep private details out of lock screen previews.
- **Chat** — Explain who can reply and where to continue. Match the names people see in the destination app.
- **Replays** — Say what blocked the search, then give the observed count, required threshold and next step. Distinguish missing evidence from a failed check.

Keep machine-readable fields, exit codes and command names stable. Before changing an error message, check whether a client parses it. Prefer stable identifiers for new integrations and test compatibility with older clients.
