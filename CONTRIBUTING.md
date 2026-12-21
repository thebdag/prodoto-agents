# Contributing

Thank you for helping. [AGENTS.md](AGENTS.md) has the layout of the repository and the rules for people and coding agents alike. Please read it first.

## Before you open a pull request

1. Run `npm ci` once, then `npm run verify`. It runs the repository checks, the plugin validation, the type check and the tests. It has to pass.
2. Add a test for what you changed. Tests run in Claude Code's own engine and need no network, API key or git repository.
3. If users will notice the change, add a new top entry to [CHANGELOG.md](CHANGELOG.md) and set the same version in `.claude-plugin/plugin.json`. A line only for contributors starts with "For contributors:".
4. Write in plain English, also in messages that the hooks show.

## Changing a check, gate or stop

Read [docs/adr/0001-why-the-checks-exist.md](docs/adr/0001-why-the-checks-exist.md) first. Each entry there was a real miss, and it names the part of the plugin that answers it.

If you found a new miss, open an issue with the same five lines. Leave out project names.

## Security problems

Do not report them in an issue. See [SECURITY.md](SECURITY.md).
