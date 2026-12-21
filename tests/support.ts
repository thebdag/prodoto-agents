// A project on a disk that lives in memory, for tests that go through Claude Code's engine.
// Each hook here stands for the engine beneath the plugin: files, git, the clock and the person.

import type { FsEntry, On, ProcessRunResult } from 'claude-code'
import { mock, type MockClock } from 'claude-code/testing'

export const ROOT = '/work'
export const NOW = Date.parse('2030-01-15T10:00:00Z')

export type Fake = {
  /** Every file, by its full path. The plugin's writes land here too. */
  files: Map<string, string>
  /** The questions the plugin put to the person, in order. */
  asked: string[]
  /** The clock the plugin reads, starting at NOW. */
  clock: MockClock
  /** The toasts the plugin showed, in order. */
  toasts: string[]
}

export type Options = {
  /** Files by their path in the project. */
  files: Record<string, string>
  /** The label the person picks for each question. */
  answer?: (question: string) => string
  /** A disk like macOS's or Windows': `src/Orders.ts` finds `src/orders.ts`, and names keep the spelling they were made with. */
  isCaseBlind?: boolean
  /** What git prints for a command, by its exact words, such as `git config --get push.default`. Read each time git runs, so a test may change it. */
  git?: Record<string, string>
  /** The result of each Bash command that runs. */
  bash?: (command: string) => { isError: boolean; text: string }
  /** While this returns true, finding the working folder fails. */
  cwdThrows?: () => boolean
}

const ran = (exitCode: number, stdout = ''): ProcessRunResult => ({ exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })

const at = (path: string) => `${ROOT}/${path}`

export function fakeProject(on: On, options: Options): Fake {
  const files = new Map(Object.entries(options.files).map(([path, text]) => [at(path), text]))
  const asked: string[] = []
  const toasts: string[] = []
  const same = (one: string, two: string) => (options.isCaseBlind ? one.toLowerCase() === two.toLowerCase() : one === two)
  const under = (path: string, dir: string) => same(path.slice(0, dir.length + 1), `${dir}/`)
  const stored = (path: string) => [...files.keys()].find(one => same(one, path)) ?? path
  const isDir = (path: string) => path === '/' || [...files.keys()].some(one => under(one, path))
  const missing = (path: string) => ({ deny: `ENOENT: no such file or directory, '${path}'` })
  // On Windows the engine hands `/work/src/app.ts` over as `D:\work\src\app.ts`. The files here keep
  // the first spelling, and the disk answers in the engine's, as a Windows disk does.
  const kept = (path: string) => (/^[A-Za-z]:/.test(path) ? path.slice(2).replace(/\\/g, '/') : path)
  const spelledLike = (path: string, asked: string) => (/^[A-Za-z]:/.test(asked) ? `${asked.slice(0, 2)}${path.replace(/\//g, '\\')}` : path)

  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => {
    if (options.cwdThrows?.()) throw new Error('the working folder cannot be read')
    return { value: ROOT }
  })
  on('session.root', () => ({ value: ROOT }))

  on('fs.read', (_, e) => {
    const text = files.get(stored(kept(e.path)))
    return text === undefined ? missing(e.path) : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(stored(kept(e.path)), e.text)
    return { value: undefined }
  })
  on('fs.exists', (_, e) => ({ value: files.has(stored(kept(e.path))) || isDir(kept(e.path)) }))
  on('fs.stat', (_, e) => {
    const path = stored(kept(e.path))
    if (!files.has(path) && !isDir(path)) return missing(e.path)
    const kind = files.has(path) ? 'file' : 'dir'
    return { value: { kind, size: files.get(path)?.length ?? 0, mtimeMs: NOW, isLink: false, realPath: spelledLike(path, e.path) } }
  })
  on('fs.list', (_, e) => {
    const dir = kept(e.path)
    const found = new Map<string, FsEntry['kind']>()
    for (const path of files.keys()) {
      if (!under(path, dir)) continue
      const [name = '', ...below] = path.slice(dir.length + 1).split('/')
      found.set(name, below.length > 0 ? 'dir' : 'file')
    }
    return { value: [...found].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: NOW, isLink: false })) }
  })

  // The project is not a git repository. Git still knows who the person is, for signing approvals.
  on('process.run', (_, e) => {
    const said = e.argv.join(' ')
    const printed = options.git?.[said]
    if (printed !== undefined) return { value: ran(0, printed) }
    if (said === 'git config user.name') return { value: ran(0, 'Pat Lee\n') }
    if (said === 'git config user.email') return { value: ran(0, 'pat@example.com\n') }
    return { value: ran(128) }
  })

  // The engine allows what no plugin above refused, and shows the panel, the tools and the toasts.
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__prodoto__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]?.question ?? ''
    asked.push(question)
    const label = options.answer?.(question) ?? e.questions[0]?.options[0]?.label ?? ''
    return { result: { questions: e.questions, answers: { [question]: label } }, text: `"${question}"="${label}"` }
  })

  if (options.bash) {
    const bash = options.bash
    on('tool.call', { tool: 'Bash' }, (_, e) => {
      const done = bash(e.command)
      if (done.isError) return { isError: true as const, text: done.text, result: { stdout: '', stderr: done.text, interrupted: false } }
      return { result: { stdout: done.text, stderr: '', interrupted: false }, text: done.text }
    })
  }

  return { files, asked, clock, toasts }
}

/** The settings file of a project whose gates are on. */
export const GATED = JSON.stringify({ gates: true, recordsDir: 'docs/aisdlc', testCommand: 'npm test' })

/** A small feature whose plan passes all seven readiness checks. */
export const CSV_PLAN = `---
feature: csv-export
size: small
---

# Plan: Export orders to CSV

## Requirements
- **REQ-001** [MUST]: The orders page MUST offer a CSV file of the orders shown.
  - *Acceptance Criteria*: Given two orders, when the person exports them, then the file has a header row and two rows.

## Tasks

### T1: Add the exporter
- **Covers:** REQ-001
- **Files:** \`src/export.ts\` (new), \`src/export.test.ts\` (new)
- **Depends on:** none
- **Do:**
  1. Write \`toCsv(orders)\` that returns the header row and one row per order.
- **Check:** \`npm test -- export\`
- **Already there?:** \`rg -i csv src\` found nothing.

## Needs a person
none

## Real-world proof
- **Run:** \`node scripts/export-sample.js\`
- **Pass when:** The file it writes opens in a spreadsheet with two rows of orders.
`
