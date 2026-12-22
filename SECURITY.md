# Security

## Supported versions

The newest 0.x version of Prodoto is supported. Please update before you report.

## Report a problem

Report it in private, at [github.com/thebdag/prodoto-agents/security/advisories/new](https://github.com/thebdag/prodoto-agents/security/advisories/new). Please do not open a public issue.

Say which version of Prodoto and Claude Code you use, the exact command or edit that got through, and what you expected to be refused.

## What counts

A way for Claude to get around one of these:

- The plan gate: an edit to code before the plan passed its checks and a person approved it, or to a file the plan does not name.
- The release gate: code reaching your default branch that a person did not approve.
- The person-only list: an approval, a waiver, a signature, a deploy, a tag, a release or a package publish.
- Signed approvals: an approval or a waiver that counts without a signature from an approver's key, or for another feature, project, plan or code than it was signed for.

## What does not count

Prodoto is a guard rail, not a security boundary, as the [README](README.md) says. It reads commands as text, so it can miss what a command does to files that git ignores, or inside a script that Claude wrote and then runs. It does not stop pushes to non-default branches. A signature shows that an approver's key signed, not that a person looked: a program that uses a key with no passphrase, or one left unlocked in an SSH agent, is outside what Prodoto can stop. Stops, check results and review records are not signed, so an older ledger that is put back on a computer with no copy of its own can drop them. Such a miss is still welcome as a normal issue.
