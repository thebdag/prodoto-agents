# Prodoto

**Portable AI SDLC, for individuals and small teams.**

A control plane for Claude Code, Anthropic's coding agent, that takes a feature through the software development life cycle (SDLC): plan the whole feature, approve it, then build it once.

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
| **Plan gate** | Claude cannot edit your code until the plan passes seven checks and you approve it. Then its edit tools may change only the files the plan names. A shell command is checked after it runs: see Stops. |
| **Release gate** | Claude can bring only code you approved to your default branch. A conflict-free merge with newer code from there needs no new approval. |
| **Stops** | Work halts when a command changes a file the plan does not name, the same check fails three times in a row, or Claude reports that it needs a new file, requirement or risk decision. |
| **Person only** | Claude is refused approvals, waivers, signing, the deploy commands you list, and common ones for deploys, tags, releases and package publishing. |
| **Ledger** | Approvals, waivers and check results are recorded in your project. Each approval and waiver is signed with the approver's SSH key, so it counts on every computer that has the ledger. One that is forged, changed or copied does not count. |
| **Panel** | Shows the stage, the lock, the checks and what is waiting on you, beside the chat. |

You run it with commands that Claude cannot use. `waive` skips one check, here number 4, until a date:

```
/prodoto:approve plan csv-export
/prodoto:approve release csv-export
/prodoto:waive 4 csv-export until 2030-01-31 because <reason>
/prodoto:status
```

**Signed approvals.** Each approver has an SSH key: a pair of files where the private half stays on their computer and signs, and the public half lets anyone check the signature. `.prodoto.json` lists each approver's name and public key. When you approve or waive, `ssh-keygen` (the tool git itself uses) signs one line that stands for exactly that decision: the project, the feature, the plan or the code, your name and the time. A key that an SSH agent or a password manager holds signs at once. Any other key signs in a terminal on Linux or macOS, where `ssh-keygen` asks you for its passphrase. In the desktop app, an IDE or on Windows, Prodoto shows one command to run in your own terminal, and you type the approve command again. An approval counts only for the plan it was given for, so to take one back, change the plan.

**The seven checks.** Code checks that the plan answers these and fits together. You and the review agents judge whether the answers are true.

1. Every requirement has a pass/fail check.
2. Every task names its files, steps, check and order.
3. No dependency loops, where tasks wait for each other.
4. No conflict with earlier specs, decisions or learnings.
5. No open question or person blocks the work.
6. None of it is already built.
7. The final check runs the real thing.

**Its limits:** it is a guard rail, not a security boundary. It reads commands as text, so it can miss what a command does: for example to files that git ignores, or inside a script that Claude wrote and then runs. It does not stop pushes to non-default branches, so keep your code host's branch protection. A signature shows that the approver's key signed, not that a person looked: a key with no passphrase, or one left unlocked in an SSH agent, can be used by any program on that computer, and Prodoto refuses Claude's signing commands only by reading them as text. So use a key that asks you each time. Stops, check results and review records are not signed: a computer that has not worked on a feature before, such as a fresh clone or a new worktree, takes them from the ledger as it finds it. Whoever can change `.prodoto.json` decides who can approve, so protect that file with your code host's review rules.

## Install

```
/plugin install prodoto --marketplace thebdag/prodoto-agents
```

Then type `/prodoto:setup` in your project. It asks where records live, whether the gates are on (off, nothing is blocked), who can approve and with which SSH key, your test command, and what counts as a deploy. It never makes a key for you: without one, it gives you the command to make it yourself.

You need git 2.38 or later, OpenSSH 8.1 or later (its `ssh-keygen` signs and checks approvals), and GitHub's `gh` tool to merge pull requests. On GitLab, Azure DevOps, AWS CodeCommit and Gerrit, a person merges: Prodoto refuses Claude's merge commands there, because it can compare only GitHub pull requests and git pushes with the approved release. With an older git, Prodoto cannot tell that a merge brings in only approved code, so it asks for a new approval. CI runs the checks and tests on Linux, macOS and Windows with Claude Code 2.1.353. The tests use a stand-in for the disk, for git and for `ssh-keygen`. Prodoto has not been tried on a real project on Windows yet. Signing and checking with a real key were tried by hand on Linux, with the two `ssh-keygen` commands that Prodoto runs and a key that an SSH agent holds. Prodoto's own approve command has not been tried with a real key yet.

## Update

Run these in a terminal, then restart Claude Code:

```
claude plugin marketplace update prodoto
claude plugin update prodoto@prodoto
```

The first refreshes the marketplace, which is the list Claude Code installs Prodoto from. The second brings in the new version. [CHANGELOG.md](CHANGELOG.md) says what to do after an update.

If the first command says "GitHub didn't say whether this is still the same repository", Claude Code cannot update Prodoto this way. Remove the marketplace, add it again and install:

```
claude plugin marketplace remove prodoto
claude plugin marketplace add thebdag/prodoto-agents
claude plugin install prodoto@prodoto
```

The removal uninstalls Prodoto and may delete what it saved on your computer. Your settings and your ledger are files in your project, so they stay. This was seen in December 2026. The likely cause is that this repository uses SHA-256 git objects, a newer way for git to name commits, which the update in Claude Code does not seem to handle yet. A new install works.

## Use

`/prodoto:next` finds where a feature stands and does the next step. Try:

1. `/prodoto:next Let people export their orders to a CSV file`
2. `/prodoto:next The date on the invoice page is one day off for users in Japan`
3. `/prodoto:advocate-adversary Check docs/migration-plan.md against our current database schema`

Even a small change needs a short plan. Anything larger or riskier is also reviewed: one agent has to prove the plan and the code right, another wrong, and a third settles it.

**Always pick a model and an effort level (how much Claude thinks) that fit the work.** Plan on Opus with high effort, or xhigh for high-risk work. Sonnet with medium is enough for small changes and after the plan is approved. You set these with `/model` and `/effort`; Claude sets them for its agents.

## Privacy

Prodoto has no server and collects nothing. Claude Code's own folder keeps the project's path, a copy of its ledger and a list of the check results this computer recorded. None of it grants an approval. The plugin's code goes online only to check a pull request before a merge. Installing it also downloads TypeScript from npm into the plugin's folder. Only people who work on the plugin need it.

## Working on the plugin

[AGENTS.md](AGENTS.md) has the layout, the checks CI runs and how to run them, for people and coding agents alike.

## Licence

[MIT](LICENSE)
