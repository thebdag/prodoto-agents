# AGENTS.md

Prodoto is a Claude Code plugin. Its control plane is TypeScript that Claude Code runs as it is: no build step, no runtime dependencies.

## Layout

- `hooks/`: the control plane (gates, ledger, panel). Rules: [hooks/AGENTS.md](hooks/AGENTS.md).
- `skills/`: the stages, one `SKILL.md` each. `agents/`: the review and build agents. Rules for both: [docs/standards/skills-and-agents.md](docs/standards/skills-and-agents.md).
- `tests/`: tests that run in Claude Code's own engine. Rules: [tests/AGENTS.md](tests/AGENTS.md).
- `types/`: the types the plugin exports. `.claude-plugin/`: the plugin and marketplace manifests.
- `dev/`: Claude Code's plugin API types. Generated, never edited by hand: [docs/standards/raising-claude-code.md](docs/standards/raising-claude-code.md).
- `docs/adr/`: why the checks and gates are what they are. Read it before you change one.
- `scripts/check.mjs`: repository rules that have no exceptions.

## Verify

You need Node 22 or later and Claude Code. Run `npm ci` once, then:

```
npm run verify      # all four below, in this order. CI runs the same on Linux and macOS.
npm run check       # scripts/check.mjs
npm run validate    # claude plugin validate --strict, for the plugin and the marketplace
npm run typecheck   # tsc -p .
npm test            # claude plugin test .
```

Try your copy in a session with `claude --plugin-dir .`. Hooks in `.claude/settings.json` refuse edits to generated files, ask a person before an edit to a rule file, and run `npm run verify` before Claude ends a turn that changed something.

## Guidelines

- Write for people, in plain English: short sentences, and explain a term the first time it appears. This goes for the README, the CHANGELOG, skills, agents and every message the hooks show.
- A change users notice gets a new top entry in `CHANGELOG.md` and the same version in `.claude-plugin/plugin.json`. Lines only for contributors start with "For contributors:".
- A commit subject is one plain sentence. An area in front, such as `README:` or `CI:`, is fine.
- The repository uses SHA-256 git objects. `actions/checkout` cannot fetch them, so CI fetches with plain git. Keep it that way.
- If a rule can be checked by code, put it in `scripts/check.mjs` or a test, not here.

## Learning Loop

- Do not append directly to `AGENTS.md` or any standing rule file during a task.
- Log candidate learnings only in the current PR description or a temporary, gitignored session note.
- At task completion or PR review, propose at most 3 concrete promotions: a linter/hook for invariants, or a 1-2 line edit to the narrowest `AGENTS.md` for recurring judgment calls.
- Apply promotions only after human approval.

Standing rule files: every `AGENTS.md` and `CLAUDE.md`, `docs/adr/`, `docs/standards/`, `.claude/` and `scripts/check.mjs`. Session notes go in `.agent-notes/`, which git ignores.
