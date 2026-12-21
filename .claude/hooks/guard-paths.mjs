// PreToolUse hook for Claude's file edits in this repository (see .claude/settings.json).
// - Generated files are never edited by hand: the edit is refused (exit 2).
// - Standing rule files change only with a person's yes (the Learning Loop in AGENTS.md): the edit is asked about.
// It sees Edit, Write, MultiEdit and NotebookEdit only. A shell command that writes these files is caught by CI.

import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'

const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()
const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path
if (typeof target !== 'string' || target === '') process.exit(0)

const path = relative(root, resolve(root, target)).split('\\').join('/')
if (path === '' || path.startsWith('../') || isAbsolute(path)) process.exit(0)

const GENERATED = [/^dev\//, /^\.claude-plugin\/types\//]
const STANDING = [/(^|\/)AGENTS\.md$/i, /(^|\/)CLAUDE\.md$/i, /^docs\/adr\//, /^docs\/standards\//, /^\.claude\//, /^scripts\/check\.mjs$/]

if (GENERATED.some(one => one.test(path))) {
  console.error(
    `Refused: ${path} is written by Claude Code, not by hand. ` +
      'To raise the Claude Code version, follow docs/standards/raising-claude-code.md.',
  )
  process.exit(2)
}

if (STANDING.some(one => one.test(path))) {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason:
          `${path} is a standing rule file. Learning Loop (AGENTS.md): change it only after a person approves. ` +
          'During a task, log candidate learnings in the PR description or .agent-notes/ instead.',
      },
    }),
  )
}
process.exit(0)
