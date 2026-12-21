// Stop hook (see .claude/settings.json): before Claude ends its turn, run `npm run verify` if anything changed.
// A failure blocks the stop (exit 2) and tells Claude what failed. On the next stop it lets go, so a check
// that cannot be fixed here never traps the session in a loop; CI runs the same checks on the pull request.

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()
if (input.stop_hook_active) process.exit(0)

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

// Something to check: files changed, or commits not pushed yet.
const changed = git('status', '--porcelain') !== '' || git('rev-list', '--count', '@{upstream}..HEAD').replace(/^0$/, '') !== ''
if (!changed) process.exit(0)

if (!existsSync(join(root, 'node_modules', 'typescript'))) {
  console.error('Verify could not run: TypeScript is not installed. Run `npm ci`, then `npm run verify`.')
  process.exit(2)
}

const run = spawnSync('npm', ['run', 'verify'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' })
if (run.status === 0) process.exit(0)

const output = `${run.stdout ?? ''}${run.stderr ?? ''}`.trimEnd().split('\n').slice(-60).join('\n')
const why = output || run.error?.message || `npm exited with ${run.status ?? run.signal} and printed nothing`
console.error(`\`npm run verify\` failed. Fix this before you finish (the last lines of its output):\n\n${why}`)
process.exit(2)
