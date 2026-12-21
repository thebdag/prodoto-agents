---
name: setup
description: Sets Prodoto up in a project - where records live, whether the gates are on, who can approve and with which SSH key, the test command, and which commands deploy. Use on the first run in a project, or when the person wants to change these settings.
---

# Set up Prodoto

The settings go in `.prodoto.json` at the top of the project.

1. Look before you ask. Find out:
   - whether this is a git repository, and its default branch;
   - the test command (package file, Makefile, CI files, README);
   - commands that deploy, release, publish or change live systems (scripts, Makefile, CI files, infrastructure folders);
   - folders that already hold PRDs, specs or decisions;
   - the person's public SSH keys: `git config --get user.signingkey`, `ssh-add -L`, and the `.pub` files in `~/.ssh`. Read public keys only. Never open, print or copy a private key, which is the file without `.pub`.
2. Ask the person these five things, with what you found as the recommended answer. Use AskUserQuestion, in two rounds at most.
   1. **Where do the records live?** Recommend `docs/aisdlc`.
   2. **Gates on or off?** On: Claude cannot change code until the plan passes seven checks and a person approves it, and cannot merge until a person approves the release. Off: the same steps, and nothing is blocked. Say plainly that "on" also stops quick edits; a small fix then needs a short plan.
   3. **Who can approve, and with which key?** Every approval is signed with an SSH key: a pair of files where the private half stays on the person's computer and signs, and the public half (the `.pub` file) lets anyone check the signature. Show the public keys you found, each with its fingerprint from `ssh-keygen -lf <file>`, and ask which one is theirs to approve with and what name to record. There is no "anyone": the list needs at least one person with a key.
      - No key yet: do not make one, and do not offer to. Give the person this command to run in their own terminal, wait, then read the new `.pub` file: `ssh-keygen -t ed25519 -f ~/.ssh/prodoto_approval -C "prodoto approval"`
      - Say what the passphrase is for. `ssh-keygen` asks for one when it makes the key, and again each time the key signs. That is what makes an approval theirs: a key with no passphrase, or one left unlocked in an SSH agent, can be used by any program on the computer. A key in a password manager or on a hardware key that asks for a touch is as good.
      - A teammate joins later with their name and the one line of their `.pub` file. They send the public half only.
   4. **The test command.** The one command that runs all the tests.
   5. **What counts as a deploy?** Claude will never run these. Tags, releases and package publishing are always on the list.
3. Write `.prodoto.json`:

```json
{
  "project": "orders",
  "recordsDir": "docs/aisdlc",
  "gates": true,
  "approvers": [{ "name": "Pat Lee", "key": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..." }],
  "testCommand": "npm test",
  "deployCommands": ["terraform apply"],
  "otherSpecs": ["docs/prd"],
  "defaultBranch": "main",
  "maxFailedTries": 3
}
```

   - `project` is a short name for this project, such as the repository's. It is part of every signed approval, so one copied from another project does not count. Do not change it later: every approval given so far would stop counting.
   - `approvers` has one entry for each person: the name to show, and the whole line of their public key without the comment at its end. An approver is known by the key, not by the name git is set up with.
   - `otherSpecs` lists folders or files with earlier specs. Every new plan is compared with each one.
   - `maxFailedTries` is how often one check may fail in a row before work stops. Leave it at 3 unless asked.
   - No secrets belong in this file. It is committed with the project. A public key is not a secret.
   - Coming from Prodoto 0.1: add `project` and the keys. Approvals from before 0.2.0 are not signed and no longer count, so tell the person that a feature being built needs `/prodoto:approve plan <feature>` once more. Merged features stay done.
4. Not a git repository: say that approvals of a release need git, and offer to run `git init`.
5. Commit `.prodoto.json` on the default branch, before any feature, once the person agrees. On a feature branch only, the gates would come and go with that branch. If the default branch is protected, the person merges a small pull request with it.
6. Call `mcp__prodoto__check` to see that the settings are read. Then tell the person, in five lines or fewer: what is on, who can approve and with which key (its fingerprint), that `/prodoto:next` starts a feature, that `/prodoto:status` opens the panel, and that planning needs a strong model: `/model opus` and `/effort high` before a standard feature.

While the gates are on, the person is asked before any change to `.prodoto.json`, and is told who it adds or removes as an approver. That is meant to happen. Signing, making a key and changing the key git signs with are refused for Claude: give the person the command instead.
