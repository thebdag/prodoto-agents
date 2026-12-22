# hooks/

The control plane. Claude Code loads it through `hooks.json`, starting at `register.tsx`. The root [AGENTS.md](../AGENTS.md) applies too.

- Before you change a check, gate or stop, read [docs/adr/0001-why-the-checks-exist.md](../docs/adr/0001-why-the-checks-exist.md). Each entry there was a real miss.
- End every message a person sees with one full stop: build it with `sentence()` from `text.ts`.
- `text.ts` never touches files, so it stays easy to test. File access goes in the module that needs it.
- Fail closed: when settings or records cannot be read, the gates stay on.
- Sign and check through `ssh-keygen` only. The plugin never reads a private key: it hands over the key's path.
- No network use beyond `gh pr view` before a merge, and no telemetry. The README's "Privacy" section promises this.
- `LEARNINGS.md`, `DECISIONS.md`, `ledger.json` and `.prodoto.json` in this code mean files in a user's project, not this repository's docs.
