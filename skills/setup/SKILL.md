---
name: setup
description: Sets Prodoto up in a project - where records live, whether the gates are on, who can approve, the test command, and which commands deploy. Use on the first run in a project, or when the person wants to change these settings.
---

# Set up Prodoto

The settings go in `.prodoto.json` at the top of the project.

1. Look before you ask. Find out:
   - whether this is a git repository, and its default branch;
   - the test command (package file, Makefile, CI files, README);
   - commands that deploy, release, publish or change live systems (scripts, Makefile, CI files, infrastructure folders);
   - folders that already hold PRDs, specs or decisions.
2. Ask the person these five things, with what you found as the recommended answer. Use AskUserQuestion, in two rounds at most.
   1. **Where do the records live?** Recommend `docs/aisdlc`.
   2. **Gates on or off?** On: Claude cannot change code until the plan passes seven checks and a person approves it, and cannot merge until a person approves the release. Off: the same steps, and nothing is blocked. Say plainly that "on" also stops quick edits; a small fix then needs a short plan.
   3. **Who can approve?** Git names or email addresses. Empty means anyone who works in the project.
   4. **The test command.** The one command that runs all the tests.
   5. **What counts as a deploy?** Claude will never run these. Tags, releases and package publishing are always on the list.
3. Write `.prodoto.json`:

```json
{
  "recordsDir": "docs/aisdlc",
  "gates": true,
  "approvers": [],
  "testCommand": "npm test",
  "deployCommands": ["terraform apply"],
  "otherSpecs": ["docs/prd"],
  "defaultBranch": "main",
  "maxFailedTries": 3
}
```

   - `otherSpecs` lists folders or files with earlier specs. Every new plan is compared with each one.
   - `maxFailedTries` is how often one check may fail in a row before work stops. Leave it at 3 unless asked.
   - No secrets belong in this file. It is committed with the project.
4. Not a git repository: say that approvals of a release need git, and offer to run `git init`.
5. Commit `.prodoto.json` on the default branch, before any feature, once the person agrees. On a feature branch only, the gates would come and go with that branch. If the default branch is protected, the person merges a small pull request with it.
6. Call `mcp__prodoto__check` to see that the settings are read. Then tell the person, in four lines or fewer: what is on, that `/prodoto:next` starts a feature, that `/prodoto:status` opens the panel, and that planning needs a strong model: `/model opus` and `/effort high` before a standard feature.

While the gates are on, the person is asked before any change to `.prodoto.json`. That is meant to happen.
