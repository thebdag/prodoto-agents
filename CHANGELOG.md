# Changelog

## 0.2.0

Approvals are now signed with an SSH key. An SSH key is a pair of files: the private half stays on your computer and signs, and the public half lets anyone check the signature.

- Each approver has a key, listed with their name in `.prodoto.json`. `/prodoto:approve` and `/prodoto:waive` have that key sign the decision with `ssh-keygen`, the tool git itself uses, and every later read checks the signature.
- An approval or a waiver does not count when it is written into the ledger by hand, changed after it was signed, or copied from another feature, project or plan. Of several approvals, the newest by its signed time counts.
- An approval counts on every computer that has the ledger. A teammate or a fresh clone does not approve again. Before, it counted only on the computer where it was typed.
- The release gate reads signed release approvals from the ledger, also from the branch that is being merged. What the plugin keeps on your computer no longer grants anything.
- The approver's name comes from the key list. The name git is set up with, which anyone can change, no longer matters.
- An empty list of approvers no longer means "anyone". A project needs a `project` name and at least one approver with a key, also when the gates are off.
- **After you update:** run `/prodoto:setup` to add the project name and your key. Approvals from 0.1 are not signed, so a feature that is being built needs `/prodoto:approve plan <feature>` once more. Merged features stay done.
- A key that an SSH agent or a password manager holds signs at once. Any other key: in a terminal on Linux or macOS, `ssh-keygen` signs with the key's file and asks you for its passphrase. In the desktop app, an IDE or on Windows, Prodoto shows one command to run in your own terminal, and you then type the approve command again.
- While the gates are on, Claude is refused commands that sign, that make or change an SSH key, or that change the key git signs with. Before you allow a change to `.prodoto.json`, you are told who it adds or removes as an approver. A `.prodoto.json` that Claude wants to put in a folder below is asked about too.
- When you approve, you are told how many of the check results and review records were recorded on another computer. Those are not signed, and neither are stops.
- Your computer keeps a copy of the ledgers it wrote last, so an older ledger that is put back cannot drop a stop or a newer approval. When that copy is gone and the ledger is not the one your computer last wrote, the approvals in it do not count there until you approve again.
- You need OpenSSH 8.1 or later. Only SSH keys work for now, not GPG or S/MIME. The tests sign with a stand-in for `ssh-keygen`. Checking a real signature was tried on Linux, and signing with a real key has not been tried yet.
- For contributors: `hooks/sign.ts` signs and checks, `tests/support.ts` has a stand-in for `ssh-keygen` and one for the plugin's store that a test can read and write, and `tests/sign.test.ts` covers forged, copied and unsigned approvals.

## 0.1.3

- More shell commands are refused while the gates are on: a push, a tag or a publish inside a `bash -c` text, `xargs git` and `parallel git`, `npm publish --no-git-tag-version`, a dry run that is turned off again (`--dry-run false`, `--no-dry-run`), `git tag --sort=refname v1`, `npm.cmd`, `gh.exe` and `cmd /c`, and a folder copy that would bring in `ledger.json` or `.prodoto.json`.
- Any spelling of the path to the plugin's store is refused, also when `cd` leads there.
- A plain `git push` is refused when a git setting, such as `push.default matching` or a remote's push setting, decides where it goes.
- Merges on Azure DevOps and AWS CodeCommit, and a Gerrit submit, are refused. A person merges there, and the refusal says so.
- An MCP merge, auto-merge or release that names no repository counts as one in this repository.
- More deploy commands are for a person: more `kubectl` changes, and copies to or removals from `s3://` and `gs://` storage and `az storage blob`.
- A call is refused when the project cannot be found while it is judged. Reading is still allowed.
- The README says more exactly what is checked, and where, and that a person merges on other code hosts.
- Prodoto's one-line description is now "Portable AI SDLC, for individuals and small teams", in the README and where the plugin is listed.
- For contributors: tests for the refusals above and for the stop on an unplanned file, a security policy, a contributing guide, issue forms and a pull request template, monthly Dependabot updates for npm, and a Windows job in CI.

## 0.1.2

- A plan has to spell each path as the disk does. On macOS and Windows, `src/Orders.ts` used to pass for `src/orders.ts`, and the work then stopped on a file Git reported as unplanned.
- The reason work is locked ends with one full stop, in the status, the panel, the toasts and the refusals.
- When `gh pr view` cannot read a pull request, the refusal says to check that `gh` is installed, signed in and on Claude Code's PATH.
- The README says git 2.38 or later is needed, and which systems are tested.
- For contributors: a test suite that runs in Claude Code's own engine, and CI that type-checks the hooks and runs the tests on Linux and macOS.

## 0.1.1

- The right model and effort for each stage and each agent: a section in the README, and rules in the skills and agents. Claude says so when your session's model is too small for planning, and chooses both for every agent it starts.

## 0.1.0

First version.

- Seven stages of work as commands: intent, PRD, plan, build, verify, ship, maintain, and `/prodoto:next` to go from one to the next.
- A lock on the code until seven readiness checks pass and a person approves the plan.
- Release approval for one exact version of the code. Deploys, tags and releases are left to a person.
- Advocate, adversary, reconciler and executor agents.
- A status panel beside the chat.
- A learnings file for each project, with a results row for every release.
