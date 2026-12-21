# Prodoto

**A control plane for Claude Code, Anthropic's coding agent. Plan the whole feature, approve it, then build it once.**

Rework often starts with something nobody noticed in the plan: a forgotten file, an open decision, a test that passes while the product fails. This plugin looks for those before the build.

Claude does the work: intent, PRD (product requirements), plan, build, verify, ship. Only a person can approve the plan and the release.

## The control plane

A control plane decides what may happen, apart from the agents that do the work. Here it is code, not instructions to the model. While the gates are on, it judges Claude's edits and commands before they run, and looks for unplanned changes after.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/panel-dark.png">
  <img src="assets/panel-light.png" alt="Two views of the Prodoto panel. First, the plan passes seven of seven checks and the code is locked until a person approves. Second, work has stopped because a command changed a file the plan does not name.">
</picture>

*The panel, with an example feature.*

| Control | What it does |
| :--- | :--- |
| **Plan gate** | Claude cannot edit your code until the plan passes seven checks and you approve it. Then it may edit only the files the plan names. |
| **Release gate** | Claude can bring only code you approved to your default branch. A conflict-free merge with newer code from there needs no new approval. |
| **Stops** | Work halts when a command changes a file the plan does not name, the same check fails three times in a row, or Claude reports that it needs a new file, requirement or risk decision. |
| **Person only** | Claude is refused approvals, waivers, the deploy commands you list, and common ones for deploys, tags, releases and package publishing. |
| **Ledger** | Approvals, waivers and check results are recorded in your project. A change from outside the plugin voids the approvals. |
| **Panel** | Shows the stage, the lock, the checks and what is waiting on you, beside the chat. |

You run it with commands that Claude cannot use. `waive` skips one check, here number 4, until a date:

```
/prodoto:approve plan csv-export
/prodoto:approve release csv-export
/prodoto:waive 4 csv-export until 2030-01-31 because <reason>
/prodoto:status
```

**The seven checks.** Code checks that the plan answers these and fits together. You and the review agents judge whether the answers are true.

1. Every requirement has a pass/fail check.
2. Every task names its files, steps, check and order.
3. No dependency loops, where tasks wait for each other.
4. No conflict with earlier specs, decisions or learnings.
5. No open question or person blocks the work.
6. None of it is already built.
7. The final check runs the real thing.

**Its limits:** it is a guard rail, not a security boundary. It can miss what a command does, for example to files that git ignores. It does not stop pushes to non-default branches, so keep your code host's branch protection. An approval counts only on the computer where it was typed.

## Install

```
/plugin install prodoto --marketplace thebdag/prodoto-agents
```

Then type `/prodoto:setup` in your project. It asks where records live, whether the gates are on (off, nothing is blocked), who can approve, your test command, and what counts as a deploy.

You need git 2.38 or later, and GitHub's `gh` tool to merge pull requests. With an older git, Prodoto cannot tell that a merge brings in only approved code, so it asks for a new approval. CI runs the checks and tests on Linux and macOS with Claude Code 2.1.353. Windows is not tested yet.

## Use

`/prodoto:next` finds where a feature stands and does the next step. Try:

1. `/prodoto:next Let people export their orders to a CSV file`
2. `/prodoto:next The date on the invoice page is one day off for users in Japan`
3. `/prodoto:advocate-adversary Check docs/migration-plan.md against our current database schema`

Even a small change needs a short plan. Anything larger or riskier is also reviewed: one agent has to prove the plan and the code right, another wrong, and a third settles it.

**Always pick a model and an effort level (how much Claude thinks) that fit the work.** Plan on Opus with high effort, or xhigh for high-risk work. Sonnet with medium is enough for small changes and after the plan is approved. You set these with `/model` and `/effort`; Claude sets them for its agents.

## Privacy

Prodoto has no server and collects nothing. Claude Code's own folder keeps the project's path and a copy of its ledger. The plugin's code goes online only to check a pull request before a merge.

## Working on the plugin

The control plane is in `hooks/`, the stages in `skills/`, the agents in `agents/`, and the tests in `tests/`. Run your copy with `claude --plugin-dir .`.

With Node 22 or later and Claude Code installed, these are the checks CI runs:

```
npm ci                                                            # TypeScript, for the type-check
claude plugin validate --strict .                                 # the plugin, read as Claude Code reads it
claude plugin validate --strict .claude-plugin/marketplace.json
npx tsc -p .                                                      # type-check hooks/, types/ and tests/
claude plugin test .                                              # the tests
```

`npm run validate`, `npm run typecheck` and `npm test` do the same. `claude plugin test` loads the plugin into Claude Code's own engine, as a session does. Each test gives it a project that lives in memory, so the tests need no network, API key or git repository.

`dev/` holds the types Claude Code writes for plugins, from the version that CI pins in `.github/workflows/ci.yml`. To raise that version, run the new one with `claude --plugin-dir .`, then replace what is in `dev/` with the `claude-code` and `claude-code-tools` folders it writes to `.claude-plugin/types/`.

## Licence

[MIT](LICENSE)
