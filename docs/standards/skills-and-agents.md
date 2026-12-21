# Skills and agents

Rules for `skills/*/SKILL.md` and `agents/*.md`. They live here, not in an `AGENTS.md` beside those files, because Claude Code loads every `.md` file in `agents/` as an agent.

- Person-only skills (`approve`, `waive`, `status`) keep `disable-model-invocation: true`, so Claude cannot run them.
- The review agents (`advocate`, `adversary`, `reconciler`) never change files: keep `Edit, Write, NotebookEdit, Agent` in their `disallowedTools`.
- Every agent names its `model` and `effort`. `npm run check` enforces this.
- The `description` of a skill Claude may start says what it does, then when to use it, and what it is not for where that is easy to mix up.
- Write in plain English with short sentences, for the person who reads the result.
