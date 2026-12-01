import type { HarnessNote } from '@runs/application/contracts/harness-profile.contract';
import {
  planOf,
  stricter,
  written,
} from '@runs/domain/services/permission-plan';
import type {
  HarnessSettings,
  PermissionKind,
  PermissionRuleParts,
} from '@runs/domain/value-objects/ready-profile';
import { withClaudeMemoryHook } from '@runs/infrastructure/harnesses/profiles/memory-hook';
import {
  jsonFile,
  layered,
  nativeObject,
  noteOn,
  noteOnNative,
  type ProfileTranslator,
  type TranslatedProfile,
} from '@runs/infrastructure/harnesses/profiles/profile-translator';

const HARNESS = 'claude-code';

const CLAUDE_SETTINGS = 'claude/settings.json';

/**
 * The pushes Claude Code may make without asking, for a station that names no profile. Without a profile Claude Code
 * starts in its own default mode, where a model decides each command; it lets a rebased branch's force-push through on
 * one run and refuses it on the next. Spotlight's git proxy is what keeps a run to its task's own branch, and to commits
 * that are its own, so these are safe to allow outright, and a push anywhere else is still refused there. Each rule is
 * the full command, with no wildcard: a wildcard after `origin` would also allow `--no-force-with-lease --force`, a
 * push without a lease.
 */
const OWN_BRANCH_PUSHES: readonly string[] = [
  'Bash(git push --force-with-lease origin HEAD)',
  'Bash(git push --force-with-lease -u origin HEAD)',
];

const TOOL: Readonly<Record<PermissionKind, string>> = {
  read: 'Read',
  edit: 'Edit',
  execute: 'Bash',
};

const ruleFor = (rule: PermissionRuleParts): string =>
  rule.pattern === null
    ? TOOL[rule.kind]
    : `${TOOL[rule.kind]}(${rule.pattern})`;

interface Lists {
  readonly allow: string[];
  readonly ask: string[];
  readonly deny: string[];
}

const byDefault = (
  kind: PermissionKind,
  lists: Lists,
  rule: PermissionRuleParts,
) => {
  if (rule.decision === 'deny') {
    lists.deny.push(TOOL[kind]);
  } else if (rule.decision === 'ask' && kind === 'read') {
    lists.ask.push(TOOL[kind]);
  } else if (rule.decision === 'allow' && kind === 'execute') {
    lists.allow.push(TOOL[kind]);
  }
};

export const claudeCodeProfile: ProfileTranslator = {
  native: 'json',
  lays: [CLAUDE_SETTINGS],

  bare: () => [
    jsonFile(
      CLAUDE_SETTINGS,
      withClaudeMemoryHook({ permissions: { allow: [...OWN_BRANCH_PUSHES] } }),
    ),
  ],

  translate(profile: HarnessSettings): TranslatedProfile {
    const lists: Lists = { allow: [], ask: [], deny: [] };
    const warnings: HarnessNote[] = [];
    let acceptsEdits = true;

    for (const plan of planOf(profile.rules)) {
      if (plan.bare) {
        byDefault(plan.kind, lists, plan.bare);
      } else if (plan.kind === 'execute') {
        lists.allow.push(TOOL.execute);
      }

      if (plan.kind === 'edit' && plan.otherwise !== 'allow') {
        acceptsEdits = false;
      }

      for (const rule of plan.exceptions) {
        if (rule.decision === plan.otherwise) {
          continue;
        }

        const otherwiseOutranks =
          plan.otherwise === 'deny' ||
          (plan.otherwise === 'ask' && plan.kind === 'read');

        if (!stricter(rule.decision, plan.otherwise) && otherwiseOutranks) {
          warnings.push(
            noteOn(
              HARNESS,
              rule,
              `Claude Code lets a ${plan.otherwise} rule outrank every looser one, so ${written(rule)} is ${plan.otherwise === 'deny' ? 'denied' : 'asked about'} there like the rest of ${plan.kind}`,
            ),
          );
          continue;
        }

        lists[rule.decision].push(ruleFor(rule));
      }
    }

    for (const server of profile.mcpServers) {
      lists.allow.push(`mcp__${server.name}`);
    }

    const common = {
      permissions: {
        allow: lists.allow,
        defaultMode: acceptsEdits ? 'acceptEdits' : 'default',
      },
    };
    const settings = layered(common, nativeObject(profile, HARNESS));

    for (const path of settings.replaced) {
      warnings.push(
        noteOnNative(
          HARNESS,
          path,
          `replaces the ${path.join('.')} Spotlight writes from permissions`,
        ),
      );
    }

    return {
      files: [jsonFile(CLAUDE_SETTINGS, withClaudeMemoryHook(settings.value))],
      env: {},
      config: {},
      session: {
        claudeCode: {
          options: {
            managedSettings: {
              permissions: {
                ask: lists.ask,
                deny: lists.deny,
                disableBypassPermissionsMode: 'disable',
              },
            },
          },
        },
      },
      warnings,
    };
  },
};
