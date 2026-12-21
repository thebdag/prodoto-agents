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
- The person-only list: an approval, a waiver, a deploy, a tag, a release or a package publish.
- The ledger seal: a change to the ledger, the learnings or the settings that does not void the approvals.

## What does not count

Prodoto is a guard rail, not a security boundary, as the [README](README.md) says. It reads commands as text, so it can miss what a command does to files that git ignores, or inside a script that Claude wrote and then runs. It does not stop pushes to non-default branches. Such a miss is still welcome as a normal issue.
