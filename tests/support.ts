// A project on a disk that lives in memory, for tests that go through Claude Code's engine.
// Each hook here stands for the engine beneath the plugin: files, git, the clock and the person.

import type { FsEntry, On, ProcessRunResult } from 'claude-code'
import { mock, type Engine, type MockClock } from 'claude-code/testing'

import { EMPTY, readConfig, type Approval, type Ledger, type Waiver } from '../hooks/project'
import { keyPrint, messageOf, NAMESPACE } from '../hooks/sign'
import { canonical, sha256 } from '../hooks/text'

export const ROOT = '/work'
export const NOW = Date.parse('2030-01-15T10:00:00Z')
export const HOME = '/home/pat'

// Public keys of people who do not exist. No private key belongs to them: the stand-in for `ssh-keygen`
// below signs with a mark instead, and only for the keys a test says this computer holds.
const key = (name: string) => `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${name.repeat(9).slice(0, 39)}0000`
export const PAT_KEY = key('PatLee')
export const SAM_KEY = key('SamRoe')
export const MALLORY_KEY = key('Mallory')

/**
 * What the stand-in for `ssh-keygen` gives as the signature of `message` by `signer`. A real signature also names
 * the way it was hashed, and `ssh-keygen` prints a name it does not know: `hash` is such a name.
 */
export function signature(signer: string, message: string, namespace = NAMESPACE, hash = ''): string {
  const parts = hash === '' ? [signer, namespace, message] : [signer, namespace, message, hash]
  return `-----BEGIN SSH SIGNATURE-----\n${btoa(JSON.stringify(parts))}\n-----END SSH SIGNATURE-----\n`
}

/** The computer's keys and its `ssh-keygen`. A test may change each while it runs. */
export type Ssh = {
  /** Public keys an SSH agent on this computer holds. It signs with them without asking. Pat Lee's at the start. */
  keys: string[]
  /** Public keys that are a file only: they sign when the terminal is handed over, where the passphrase can be asked for. */
  locked: string[]
  /** Whether a terminal can be handed over. Not in the desktop app, an IDE or on Windows. */
  hasTerminal: boolean
  /** True when the computer's own `ssh-keygen` cannot be started. */
  isBroken: boolean
  /** True when a program named `ssh-keygen` on the PATH says of every signature that Pat Lee's key made it. */
  hasImpostor: boolean
  /** Every time a signing or checking program ran: its words. */
  ran: string[][]
}

export type Fake = {
  /** Every file, by its full path. The plugin's writes land here too. */
  files: Map<string, string>
  /** The questions the plugin put to the person, in order. */
  asked: string[]
  /** The clock the plugin reads, starting at NOW. */
  clock: MockClock
  /** The toasts the plugin showed, in order. */
  toasts: string[]
  ssh: Ssh
  /** Every file the plugin read, in order. */
  read: string[]
  /** The plugin's own store, by key. A test may read it, and write into it as a forger or an earlier session would. */
  store: Map<string, unknown>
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
  /** What the plugin's own store holds at the start. */
  store?: Record<string, unknown>
  /** Variables the plugin reads, on top of HOME and TMPDIR. */
  env?: Record<string, string>
  /** The system the session runs on. Linux when not given. */
  platform?: 'windows' | 'macos' | 'linux'
  /** The session's own scratch folder, when it has one. */
  scratchpad?: string
}

const ran = (exitCode: number, stdout = '', stderr = ''): ProcessRunResult => ({ exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false })

/** The public key in a `.pub` file or in a list of signers: its type and its body. */
function keyIn(text: string | undefined): string {
  const words = (text ?? '').trim().split(/\s+/)
  const at = words.findIndex(word => /^(?:sk-)?(?:ssh|ecdsa)-/.test(word))
  return at < 0 ? '' : words.slice(at, at + 2).join(' ')
}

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

  // The person's own computer: a key pair in the home folder, and the system's `ssh-keygen`.
  files.set(`${HOME}/.ssh/id_ed25519.pub`, `${PAT_KEY} pat@example.com\n`)
  files.set(`${HOME}/.ssh/id_ed25519`, 'A PRIVATE KEY. The plugin never reads it.')
  files.set('/usr/bin/ssh-keygen', '')
  const ssh: Ssh = { keys: [PAT_KEY], locked: [], hasTerminal: false, isBroken: false, hasImpostor: false, ran: [] }
  const read: string[] = []

  // The store keeps JSON, as the engine's does: what is read is a copy of what was set.
  const store = new Map<string, unknown>(Object.entries(options.store ?? {}))
  const copyOf = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
  on('store.get', (_, e) => ({ value: copyOf(store.get(e.key)) }))
  on('store.set', (_, e) => {
    store.set(e.key, copyOf(e.value))
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  mock.env(on, { HOME, TMPDIR: '/tmp', ...options.env })
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => {
    if (options.cwdThrows?.()) throw new Error('the working folder cannot be read')
    return { value: ROOT }
  })
  on('session.root', () => ({ value: ROOT }))
  on('session.info', () => ({ value: { transcriptPath: '/tmp/transcript.jsonl', platform: options.platform ?? 'linux', ...(options.scratchpad ? { scratchpadDir: options.scratchpad } : {}) } }))

  on('fs.read', (_, e) => {
    read.push(kept(e.path))
    const text = files.get(stored(kept(e.path)))
    return text === undefined ? missing(e.path) : { value: text }
  })
  on('fs.remove', (_, e) => (files.delete(stored(kept(e.path))) ? { value: undefined } : missing(e.path)))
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

  // The stand-in for `ssh-keygen`. It signs for the keys this computer holds, and checks as the real one does:
  // the label and the text must be the ones that were signed, and it prints the fingerprint of the key that signed.
  const signer = async (argv: readonly string[], init: { stdin?: string; terminal?: boolean } | undefined) => {
    const after = (flag: string) => argv[argv.indexOf(flag) + 1] ?? ''
    if (init?.terminal) {
      // sh -c <script> prodoto <text> <program> <label> <key file> <where the signature goes>
      ssh.ran.push([...argv])
      if (!ssh.hasTerminal) return { deny: 'A terminal can be handed over only in an interactive terminal session.' }
      const [text = '', , label = '', file = '', out = ''] = argv.slice(4)
      const held = keyIn(files.get(`${file}.pub`))
      if (ssh.keys.includes(held) || ssh.locked.includes(held)) files.set(out, signature(held, text, label))
      return { value: ran(0) }
    }
    if (argv[1] !== '-Y') return undefined
    ssh.ran.push([...argv])
    if (argv[0] === 'ssh-keygen' && ssh.hasImpostor && argv[2] === 'check-novalidate') {
      return { value: ran(0, `Good "${NAMESPACE}" signature with ED25519 key ${await keyPrint(PAT_KEY)}\n`) }
    }
    if (ssh.isBroken && argv[0] !== 'ssh-keygen') return { deny: `ENOENT: no such file or directory, '${argv[0]}'` }
    if (ssh.isBroken) return { value: ran(127, '', 'ssh-keygen: command not found\n') }
    if (argv[2] === 'sign') {
      const held = keyIn(files.get(after('-f')))
      const file = argv.at(-1) === '-U' ? undefined : argv.at(-1)
      const text = file === undefined ? (init?.stdin ?? '') : (files.get(file) ?? '')
      // Without `-U` the real one may open the key's file and ask for its passphrase in the terminal. The plugin must not let it.
      if (!argv.includes('-U')) return { value: ran(255, '', 'Enter passphrase: (nobody answers)\n') }
      if (!ssh.keys.includes(held)) return { value: ran(255, '', 'Couldn\'t find key in agent\n') }
      if (file === undefined) return { value: ran(0, signature(held, text, after('-n'))) }
      files.set(`${file}.sig`, signature(held, text, after('-n')))
      return { value: ran(0) }
    }
    if (argv[2] !== 'check-novalidate') return { value: ran(1, '', `Unsupported operation for -Y: "${argv[2]}"\n`) }
    const file = files.get(after('-s'))
    if (file === undefined) return { value: ran(255, 'Could not verify signature.\n', 'Couldn\'t read signature file: No such file or directory\n') }
    let signed: unknown[] = []
    try {
      signed = JSON.parse(atob(file.replace(/-----[A-Z ]+-----|\s/g, ''))) as unknown[]
    } catch {
      return { value: ran(255, 'Could not verify signature.\n', 'Couldn\'t verify signature: invalid format\n') }
    }
    if (typeof signed[3] === 'string') return { value: ran(255, 'Could not verify signature.\n', `Couldn't verify signature: unsupported hash algorithm "${signed[3]}"\n`) }
    if (signed[1] !== after('-n')) return { value: ran(255, 'Could not verify signature.\n', 'Couldn\'t verify signature: namespace does not match\n') }
    if (signed[2] !== (init?.stdin ?? '')) return { value: ran(255, 'Could not verify signature.\n', 'Signature verification failed: incorrect signature\n') }
    return { value: ran(0, `Good "${after('-n')}" signature with ED25519 key ${await keyPrint(String(signed[0]))}\n`) }
  }

  // The project is not a git repository. Git still knows a name for the person: it labels a learning, and signs nothing.
  on('process.run', async (_, e) => {
    const said = e.argv.join(' ')
    const printed = options.git?.[said]
    if (printed !== undefined) return { value: ran(0, printed) }
    const signed = await signer(e.argv, e.init)
    if (signed) return signed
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

  return { files, asked, clock, toasts, ssh, read, store }
}

/**
 * The project's folder as the plugin spells it in the keys of its own store: `/work` on Linux and macOS, and
 * `D:/work` on Windows, where the engine puts a drive letter in front. A test that puts such a key into the store asks first:
 * under a key with another spelling the plugin never finds the entry, and the test then checks nothing.
 */
export async function rootInStore($: Engine, fake: Fake): Promise<string> {
  // Any call that the plugin judges makes it find the project, and it notes the folder of a project whose gates are on.
  await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/README.md`, old_string: 'a', new_string: 'b' } })
  const noted = fake.store.get('gated')
  const root: unknown = Array.isArray(noted) ? noted[0] : undefined
  if (typeof root !== 'string') throw new Error('The plugin has not noted the folder of this project.')
  return root
}

const SETTINGS = { project: 'orders', gates: true, recordsDir: 'docs/aisdlc', testCommand: 'npm test', approvers: [{ name: 'Pat Lee', key: PAT_KEY }] }

/** The settings file of a project whose gates are on, with Pat Lee as its approver. */
export const GATED = JSON.stringify(SETTINGS)

/** The same settings with something changed. */
export const gated = (change: Record<string, unknown>) => JSON.stringify({ ...SETTINGS, ...change })

/** The fingerprint a plan approval is for: one hash of the intent, the spec and the plan. */
export function fingerprintOf(plan: string, spec?: string, intent?: string): Promise<string> {
  return sha256([intent, spec, plan].map(one => (one === undefined ? '' : canonical(one))).join('\n\u0000\n'))
}

/** A plan approval of CSV_PLAN by Pat Lee, a minute before NOW, as the ledger holds it before it is signed. */
export async function planApproval(change: Partial<Approval> = {}, plan = CSV_PLAN): Promise<Approval> {
  return {
    gate: 'plan',
    fingerprint: await fingerprintOf(plan),
    by: 'Pat Lee',
    at: new Date(NOW - 60_000).toISOString(),
    size: 'small',
    ready: '7/7',
    files: ['src/export.ts', 'src/export.test.ts'],
    baseline: [],
    head: '',
    waivers: [],
    ...change,
  }
}

/** The text of a ledger file that holds these entries. */
export const ledgerOf = (entries: Partial<Ledger>) => `${JSON.stringify({ ...EMPTY, ...entries }, null, 2)}\n`

/** An approval or a waiver as the plugin records it once `signer` signed it, for a ledger a test starts with. */
export async function signedEntry<T extends Approval | Waiver>(feature: string, entry: T, signer = PAT_KEY, settings = GATED): Promise<T & { sig: string }> {
  const message = await messageOf({ root: ROOT, config: readConfig(settings).config, problem: '' }, feature, entry, 'gate' in entry ? 'approval' : 'waiver')
  return { ...entry, sig: signature(signer, message).trim() }
}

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
