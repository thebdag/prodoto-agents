# Raising the Claude Code version

CI holds this repository to one Claude Code release: its plugin checker, its test runner and its types. That version is written in three places, and `npm run check` fails when they differ:

1. `CLAUDE_CODE_VERSION` in `.github/workflows/ci.yml`.
2. The first line of `dev/claude-code.d.ts`, which Claude Code writes.
3. The Install section of `README.md`.

To raise it:

1. Install the new version and run your copy with `claude --plugin-dir .`. Claude Code writes its types to `.claude-plugin/types/`, which git ignores.
2. Copy `.claude-plugin/types/claude-code/index.d.ts` over `dev/claude-code.d.ts`. Copy it; do not edit it. A hook refuses edits in `dev/`.
3. Set the new version in `ci.yml` and in `README.md`.
4. Run `npm run verify`.
