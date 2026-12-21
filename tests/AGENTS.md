# tests/

The root [AGENTS.md](../AGENTS.md) applies too.

- `npm test` runs `tests/*.test.ts(x)` in Claude Code's own engine, with the plugin loaded as in a session. Import `describe`, `test` and `expect` from `claude-code/testing`.
- Build each project in memory with `fakeProject` from `support.ts`. The tests need no network, API key or git repository. Keep it that way.
- Disks on macOS and Windows ignore letter case. When the spelling of a path matters, also test with `isCaseBlind: true`.
