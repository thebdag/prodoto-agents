# Changelog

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
